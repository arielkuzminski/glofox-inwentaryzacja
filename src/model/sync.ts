// Protokół synchronizacji laptop ↔ telefon (ADR 0003). Czyste funkcje, bez transportu.
//
// Laptop jest źródłem prawdy: wysyła telefonowi wycinek raportu (`hello`), telefon
// odsyła swoje wpisy spisu (`events`), laptop potwierdza je (`ack`). Wszystko łączy się
// po `id`, więc ponowne wysłanie tej samej paczki niczego nie dubluje.

import { latestSnapshotSource } from "./quickCount";
import { unionById } from "./merge";
import { LedgerEvent, Product, ReportState, UnmatchedCount } from "./types";

export const SYNC_VERSION = 1;

/** To, czego telefon potrzebuje do szybkiego spisu: katalog, stany i dotychczasowy spis sesji. */
export interface PhoneSubset {
  source: string;
  catalog: Product[];
  ledger: LedgerEvent[];
  unmatchedCounts: UnmatchedCount[];
}

export type SyncMessage =
  | { type: "hello"; v: number; subset: PhoneSubset }
  | { type: "events"; v: number; events: LedgerEvent[]; unmatched: UnmatchedCount[] }
  | { type: "ack"; v: number; ids: string[] }
  // Laptop zakończył sesję („Zakończ sesję”) — telefon przestaje się łączyć i prosi o nowy kod.
  // Stary telefon (bez tej obsługi) ignoruje nieznany typ w `parseMessage`, więc wersja zostaje 1.
  | { type: "bye"; v: number };

const isObj = (x: unknown): x is Record<string, unknown> =>
  typeof x === "object" && x !== null && !Array.isArray(x);

const hasId = (x: unknown): boolean => isObj(x) && typeof x.id === "string";

/** Waliduje wiadomość z sieci. Zły kształt albo inna wersja → null (ignorujemy, nie wywracamy aplikacji). */
export function parseMessage(raw: unknown): SyncMessage | null {
  if (!isObj(raw) || raw.v !== SYNC_VERSION) return null;
  switch (raw.type) {
    case "hello": {
      const s = raw.subset;
      if (
        !isObj(s) ||
        typeof s.source !== "string" ||
        !Array.isArray(s.catalog) ||
        !Array.isArray(s.ledger) ||
        !Array.isArray(s.unmatchedCounts) ||
        !s.ledger.every(hasId)
      )
        return null;
      return raw as unknown as SyncMessage;
    }
    case "events":
      if (
        !Array.isArray(raw.events) ||
        !Array.isArray(raw.unmatched) ||
        !raw.events.every(hasId) ||
        !raw.unmatched.every(hasId)
      )
        return null;
      return raw as unknown as SyncMessage;
    case "ack":
      if (!Array.isArray(raw.ids) || !raw.ids.every((i) => typeof i === "string")) return null;
      return raw as unknown as SyncMessage;
    case "bye":
      return { type: "bye", v: SYNC_VERSION };
    default:
      return null;
  }
}

/** Sesja = najnowszy snapshot raportu (jak w szybkim spisie); null gdy brak snapshotu. */
export const sessionSource = latestSnapshotSource;

/**
 * Wycinek dla telefonu: katalog + SNAPSHOT i PHYSICAL_COUNT najnowszego snapshotu
 * + nieznane kody tej sesji. Bez sprzedaży, dostaw i audytów — pełny raport bywa
 * wielomegabajtowy, wycinek to dziesiątki KB.
 */
export function phoneSubset(report: ReportState): PhoneSubset | null {
  const source = sessionSource(report);
  if (!source) return null;
  const ids = new Set<string>();
  for (const ev of report.ledger)
    if (ev.source === source && ev.type === "SNAPSHOT") ids.add(variantId(ev));
  return {
    source,
    // Tylko produkty obecne w snapshocie sesji — reszta katalogu telefonowi niepotrzebna.
    catalog: report.catalog.filter((p) =>
      p.presentations.some((pr) => ids.has(`${p.productId}::${pr.presentationId}`)),
    ),
    ledger: report.ledger.filter(
      (ev) => ev.source === source && (ev.type === "SNAPSHOT" || ev.type === "PHYSICAL_COUNT"),
    ),
    unmatchedCounts: (report.unmatchedCounts ?? []).filter((u) => u.snapshotSource === source),
  };
}

function variantId(ev: LedgerEvent): string {
  return `${ev.productId}::${ev.presentationId}`;
}

const byTime = <T extends { at: string; id: string }>(a: T, b: T) =>
  a.at.localeCompare(b.at) || a.id.localeCompare(b.id);

/** Dokłada zdarzenia i nieznane kody z drugiego urządzenia (suma po id, kolejność po czasie). */
export function applyRemote(
  report: ReportState,
  payload: { events: LedgerEvent[]; unmatched: UnmatchedCount[] },
): { report: ReportState; added: number } {
  const ledger = unionById(report.ledger, payload.events);
  const unmatched = unionById(report.unmatchedCounts ?? [], payload.unmatched);
  if (ledger.added === 0 && unmatched.added === 0) return { report, added: 0 };
  return {
    report: {
      ...report,
      ledger: ledger.items.sort(byTime),
      unmatchedCounts: unmatched.items.sort(byTime),
    },
    added: ledger.added + unmatched.added,
  };
}

/** Telefon przyjmuje `hello`: katalog z laptopa wygrywa, zdarzenia się sumują. */
export function applyHello(report: ReportState, subset: PhoneSubset): ReportState {
  const known = new Set(subset.catalog.map((p) => p.productId));
  const merged = applyRemote(report, { events: subset.ledger, unmatched: subset.unmatchedCounts }).report;
  return {
    ...merged,
    catalog: [...merged.catalog.filter((p) => !known.has(p.productId)), ...subset.catalog],
  };
}

/** Wpisy spisu tej sesji, których laptop jeszcze nie potwierdził. */
export function pendingSync(
  report: ReportState,
  source: string,
  acked: ReadonlySet<string>,
): { events: LedgerEvent[]; unmatched: UnmatchedCount[] } {
  return {
    events: report.ledger.filter(
      (ev) => ev.type === "PHYSICAL_COUNT" && ev.source === source && !acked.has(ev.id),
    ),
    unmatched: (report.unmatchedCounts ?? []).filter(
      (u) => u.snapshotSource === source && !acked.has(u.id),
    ),
  };
}

/**
 * Wszystkie wpisy spisu z telefonu (dowolna sesja), których laptop nie potwierdził.
 * Telefon w trybie sparowanym nie tworzy innych zdarzeń niż PHYSICAL_COUNT i nieznane
 * kody, a wszystko z `hello` od razu trafia do `acked` — więc to jest dokładnie kolejka
 * do wysłania, także po zmianie snapshotu albo przeniesieniu wpisów do nowej sesji.
 */
export function unsentEntries(
  report: ReportState,
  acked: ReadonlySet<string>,
): { events: LedgerEvent[]; unmatched: UnmatchedCount[] } {
  return {
    events: report.ledger.filter((ev) => ev.type === "PHYSICAL_COUNT" && !acked.has(ev.id)),
    unmatched: (report.unmatchedCounts ?? []).filter((u) => !acked.has(u.id)),
  };
}

export function samePairing(a: Pairing | null | undefined, b: Pairing | null | undefined): boolean {
  return !!a && !!b && a.hostId === b.hostId && a.secret === b.secret;
}

/** Identyfikator albo sekret: 128 bitów losowości w base32 (bez znaków mylących w URL). */
export function randomToken(bytes = 16): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  let bits = 0;
  let value = 0;
  let out = "";
  for (const b of buf) {
    value = (value << 8) | b;
    bits += 8;
    while (bits >= 5) {
      out += alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += alphabet[(value << (5 - bits)) & 31];
  return out;
}

export const PAIR_PREFIX = "glofox-inw-";

/** Dane parowania zakodowane w kodzie QR: `…#szybki-spis?pair=<hostId>.<secret>`. */
export interface Pairing {
  hostId: string;
  secret: string;
}

export function pairingFromHash(hash: string): Pairing | null {
  const m = /[?&]pair=([a-z0-9-]+)\.([a-z0-9]+)/.exec(hash);
  if (!m || !m[1].startsWith(PAIR_PREFIX)) return null;
  return { hostId: m[1], secret: m[2] };
}

export function pairingUrl(baseUrl: string, p: Pairing): string {
  return `${baseUrl}#szybki-spis?pair=${p.hostId}.${p.secret}`;
}
