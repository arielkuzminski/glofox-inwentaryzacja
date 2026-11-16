import type { Product } from "./types";

/**
 * Raport „Katalog — kontrola” (tylko odczyt): duplikaty, niespójne konwencje
 * nazw i podejrzane wpisy. Czysta funkcja — nic nie zmienia w katalogu.
 *
 * Własna, mała normalizacja (celowo bez zależności od match.ts).
 */

export type CatalogSeverity = "error" | "info";

export interface CatalogItemRef {
  productId: string;
  name: string;
}

export interface CatalogDuplicate {
  kind: "ean" | "name";
  /** error = realny duplikat; info = np. para z kaucją „[k]”, która jest zamierzona. */
  severity: CatalogSeverity;
  items: CatalogItemRef[];
  note: string;
}

export interface CatalogConvention {
  productId: string;
  name: string;
  issue: string;
  severity: "info";
}

export interface CatalogSuspicious {
  productId: string;
  name: string;
  issue: string;
}

export interface CatalogCheckResult {
  duplicates: CatalogDuplicate[];
  conventions: CatalogConvention[];
  suspicious: CatalogSuspicious[];
}

/**
 * Produkty, które fizycznie nie mają kodu kreskowego (usługi, karnety, kaucje).
 * Porównujemy po znormalizowanej nazwie (małe litery, bez diakrytyków).
 */
export const NO_EAN_EXCEPTIONS = [
  "kaucj", // dowolna kaucja (kaucja, kaucje…)
  "karta czlonkowska",
  "zamrozenie",
  "wejscie jednorazowe",
  "anulowanie blokady",
  "klodka",
];

const EAN_RE = /(?<!\d)\d{8,14}(?!\d)/g;
const EAN_START_RE = /^\s*\d{8,14}(?!\d)/;
const EAN_END_RE = /(?<!\d)\d{8,14}\s*(?:\[k\]|\(k\))?\s*$/i;
const DEPOSIT_RE = /\[k\]|\(k\)/i;

function fold(s: string): string {
  return s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .toLowerCase();
}

function eansOf(name: string): string[] {
  return name.match(EAN_RE) ?? [];
}

function hasDeposit(name: string): boolean {
  return DEPOSIT_RE.test(name);
}

/**
 * Klucz porównania nazw: bez EAN i [k], bez diakrytyków, litery/cyfry rozdzielone
 * ("80ml" = "80 ML"), tokeny posortowane (kolejność słów bywa różna w dwóch wpisach).
 */
function nameKey(name: string): string {
  const stripped = fold(name.replace(EAN_RE, " ").replace(DEPOSIT_RE, " "))
    .replace(/(\d)([a-z])/g, "$1 $2")
    .replace(/([a-z])(\d)/g, "$1 $2")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  return stripped.split(" ").filter(Boolean).sort().join(" ");
}

function isException(name: string): boolean {
  const f = fold(name);
  return NO_EAN_EXCEPTIONS.some((e) => f.includes(e));
}

const ref = (p: Product): CatalogItemRef => ({ productId: p.productId, name: p.name });

type EanPos = "start" | "end" | "middle" | "none";

function eanPosition(name: string): EanPos {
  if (eansOf(name).length === 0) return "none";
  if (EAN_START_RE.test(name)) return "start";
  if (EAN_END_RE.test(name)) return "end";
  return "middle";
}

const POS_LABEL: Record<EanPos, string> = {
  start: "na początku nazwy",
  end: "na końcu nazwy",
  middle: "w środku nazwy",
  none: "brak EAN w nazwie",
};

function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const k = key(it);
    if (!k) continue;
    const arr = m.get(k);
    if (arr) arr.push(it);
    else m.set(k, [it]);
  }
  return m;
}

function findDuplicates(catalog: Product[]): CatalogDuplicate[] {
  const out: CatalogDuplicate[] = [];

  // (a) ten sam EAN w dwóch różnych produktach
  const byEan = new Map<string, Product[]>();
  for (const p of catalog) {
    for (const e of new Set(eansOf(p.name))) {
      const arr = byEan.get(e);
      if (arr) arr.push(p);
      else byEan.set(e, [p]);
    }
  }
  for (const [ean, ps] of byEan) {
    if (ps.length < 2) continue;
    out.push({
      kind: "ean",
      severity: "error",
      items: ps.map(ref),
      note: `Ten sam EAN ${ean} w ${ps.length} produktach.`,
    });
  }

  // (b) ta sama znormalizowana nazwa
  for (const ps of groupBy(catalog, (p) => nameKey(p.name)).values()) {
    if (ps.length < 2) continue;
    const withK = ps.filter((p) => hasDeposit(p.name));
    const without = ps.filter((p) => !hasDeposit(p.name));
    if (withK.length === 1 && without.length === 1) {
      out.push({
        kind: "name",
        severity: "info",
        items: ps.map(ref),
        note: "Ta sama nazwa z [k] i bez [k] — to zwykle para z kaucją (zamierzona), nie błąd.",
      });
    } else {
      out.push({
        kind: "name",
        severity: "error",
        items: ps.map(ref),
        note: "Ta sama nazwa po normalizacji (bez EAN, wielkości liter, diakrytyków i kolejności słów).",
      });
    }
  }
  return out;
}

function findConventions(catalog: Product[]): CatalogConvention[] {
  // Wyjątki (usługi, kaucje) nie mają EAN z natury — nie liczą się do konwencji.
  const subject = catalog.filter((p) => !isException(p.name));
  const withPos = subject.map((p) => ({ p, pos: eanPosition(p.name) }));
  const counts: Record<EanPos, number> = { start: 0, end: 0, middle: 0, none: 0 };
  for (const x of withPos) counts[x.pos] += 1;
  const order: EanPos[] = ["start", "end", "middle", "none"]; // remis: pierwszy wygrywa
  const dominant = order.reduce((best, k) => (counts[k] > counts[best] ? k : best), order[0]);
  if (counts[dominant] === 0) return [];
  return withPos
    .filter((x) => x.pos !== dominant)
    .map(({ p, pos }) => ({
      productId: p.productId,
      name: p.name,
      severity: "info" as const,
      issue: `EAN ${POS_LABEL[pos]}, a w katalogu dominuje: ${POS_LABEL[dominant]} (${counts[dominant]} z ${subject.length}).`,
    }));
}

/** Pierwsze słowo nazwy (po ewentualnym EAN na początku). */
function firstWord(name: string): string {
  return name.replace(EAN_START_RE, "").trim().split(/\s+/)[0] ?? "";
}

/** Pierwsze słowo występujące w tylu produktach to marka, nie sierota. */
export const BRAND_MIN_COUNT = 3;

function findSuspicious(catalog: Product[]): CatalogSuspicious[] {
  const out: CatalogSuspicious[] = [];
  const firstWordCount = new Map<string, number>();
  for (const p of catalog) {
    const w = firstWord(p.name).toUpperCase();
    firstWordCount.set(w, (firstWordCount.get(w) ?? 0) + 1);
  }
  for (const p of catalog) {
    const add = (issue: string) => out.push({ productId: p.productId, name: p.name, issue });
    if (!p.name.trim()) {
      add("Pusta nazwa.");
      continue;
    }
    if (/\s{2,}/.test(p.name) || p.name !== p.name.trim()) {
      add("Podwójne lub brzegowe spacje w nazwie.");
    }
    // Sierota: sklejony, długi człon wielkimi literami (np. „LLNUTRITION”) — zwykle
    // zlepek marki albo literówka. Słowo, od którego zaczyna się ≥ BRAND_MIN_COUNT
    // produktów (np. „ALLNUTRITION”), to marka — pomijamy; literówki marki wychodzą,
    // bo występują pojedynczo.
    const fw = firstWord(p.name);
    if (
      /^[A-ZĄĆĘŁŃÓŚŹŻ]{10,}$/.test(fw) &&
      (firstWordCount.get(fw.toUpperCase()) ?? 0) < BRAND_MIN_COUNT
    ) {
      add(`Nazwa zaczyna się od podejrzanego, sklejonego prefiksu „${firstWord(p.name)}” (sierota?) — sprawdź pisownię.`);
    }
    if (eansOf(p.name).length === 0 && !isException(p.name)) {
      add("Brak EAN w nazwie produktu sprzedawanego fizycznie.");
    }
  }
  return out;
}

export function checkCatalog(catalog: Product[]): CatalogCheckResult {
  return {
    duplicates: findDuplicates(catalog),
    conventions: findConventions(catalog),
    suspicious: findSuspicious(catalog),
  };
}
