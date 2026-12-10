// Import faktury dostawy: pozycje faktury → wiersze tabeli z dopasowaniem do katalogu.
// Czyste funkcje (stan → nowy stan). Własny minimalny typ wejścia — adapter z parsera PDF
// (src/model/invoice.ts) dopinany osobno.
import { extractEan, rankMatches, type Match } from "./match";
import type { NewProductItem, VatRate } from "./stockUpdate";
import type { ParsedInvoice } from "./invoice";
import type { LedgerEvent, Product, ReportState } from "./types";

export interface ImportBatch {
  batch: string;
  expiry: string;
  qty: number;
}

export interface ImportLine {
  name: string;
  ean?: string;
  qty: number;
  unit?: string;
  netUnit?: number;
  vatRate?: number;
  needsUnitConversion?: boolean;
  /** Sztuk w opakowaniu (np. z „X12"); qty × unitsPerPack = sztuki, netUnit jest już ceną za sztukę. */
  unitsPerPack?: number;
  batches?: ImportBatch[];
}

export type ImportStatus = "matched" | "ask" | "new" | "skip";

export interface VariantRef {
  productId: string;
  presentationId: string;
}

/** Formularz nowego produktu dla wiersza „nowy produkt". */
export interface NewProductDraft {
  /** Pełna nazwa w konwencji Glofoxa: `EAN NAZWA` (EAN tylko gdy faktura go ma). */
  name: string;
  /** Cena sprzedaży brutto — WYMAGANA (puste = wiersz niegotowy). */
  price?: number;
  /** 5/8/23 — domyślnie z faktury, o ile mieści się w tym zbiorze. */
  vatRate?: VatRate;
  /** Człowiek potwierdził, że to nie duplikat istniejącego produktu. */
  dupConfirmed: boolean;
}

export interface ImportRow {
  /** Kolejny numer wiersza (stabilny klucz w tabeli). */
  id: number;
  line: ImportLine;
  status: ImportStatus;
  /** Top 5 z rankMatches. */
  candidates: Match[];
  /** Wybrany wariant (dla ask — tylko podpowiedź, dopóki człowiek nie potwierdzi). */
  chosen?: VariantRef;
  /** Opakowanie zbiorcze (Karton/Zgrzewka): człowiek podaje, ile sztuk w opakowaniu. */
  needsMultiplier: boolean;
  multiplier?: number;
  /** Ilość w sztukach do zapisu; 0 do czasu podania mnożnika. */
  qtyInUnits: number;
  warnings: string[];
  /** Obecne, gdy status = "new". */
  draft?: NewProductDraft;
  /** Kilka wariantów/produktów ma to samo najlepsze score — człowiek musi wybrać. */
  ambiguous?: boolean;
}

const BULK_UNIT = /^(karton|zgrzewka)$/i;

function isPositiveInt(n: number | undefined): n is number {
  return n !== undefined && Number.isInteger(n) && n > 0;
}

function computeQty(row: Pick<ImportRow, "line" | "needsMultiplier" | "multiplier">): number {
  if (!row.needsMultiplier) return row.line.qty * (row.line.unitsPerPack ?? 1);
  return isPositiveInt(row.multiplier) ? row.line.qty * row.multiplier : 0;
}

function computeWarnings(row: Pick<ImportRow, "line" | "needsMultiplier" | "multiplier">): string[] {
  const w: string[] = [];
  const q = row.line.qty;
  if (!Number.isFinite(q) || q <= 0) w.push("ilość musi być większa od zera");
  else if (!Number.isInteger(q)) w.push("ilość nie jest liczbą całkowitą");
  if (row.needsMultiplier && row.multiplier !== undefined && !isPositiveInt(row.multiplier)) {
    w.push("mnożnik musi być liczbą całkowitą większą od zera");
  }
  const n = computeQty(row);
  if (row.needsMultiplier && isPositiveInt(row.multiplier) && !Number.isInteger(n)) {
    w.push("ilość w sztukach nie jest całkowita");
  }
  return w;
}

const VAT_RATES: VatRate[] = [5, 8, 23];

export function defaultDraft(line: ImportLine): NewProductDraft {
  const ean = line.ean?.trim();
  const name = line.name.trim();
  const full = ean && !name.includes(ean) ? `${ean} ${name}` : name;
  const vat = VAT_RATES.find((v) => v === line.vatRate);
  return { name: full, vatRate: vat, dupConfirmed: false };
}

export function buildImportRows(lines: ImportLine[], catalog: Product[]): ImportRow[] {
  return lines.map((line, id) => {
    const candidates = rankMatches({ name: line.name, ean: line.ean }, catalog, 5);
    const top = candidates[0];
    // unitsPerPack znane → przeliczamy same; mnożnik od człowieka tylko gdy go brak
    const needsMultiplier =
      !isPositiveInt(line.unitsPerPack) &&
      (Boolean(line.needsUnitConversion) || BULK_UNIT.test((line.unit ?? "").trim()));
    let status: ImportStatus;
    let chosen: VariantRef | undefined;
    if (top && top.confidence !== "none") {
      status = top.confidence === "high" ? "matched" : "ask";
      chosen = { productId: top.productId, presentationId: top.presentationId };
    } else status = "new";
    // #11: równe najlepsze score u kilku kandydatów (np. produkt z wieloma wariantami) → nie zgadujemy.
    const ambiguous =
      !!top &&
      top.confidence !== "none" &&
      candidates.slice(1).some((c) => c.confidence !== "none" && Math.abs(c.score - top.score) < 1e-9);
    if (ambiguous) {
      if (status === "matched") status = "ask";
      chosen = undefined; // remis: człowiek wybiera wariant sam, nie zatwierdzamy losowego
    }
    if (needsMultiplier && status === "matched") status = "ask";
    const base = { line, needsMultiplier, multiplier: undefined };
    return {
      draft: status === "new" ? defaultDraft(line) : undefined,
      ambiguous: ambiguous || undefined,
      id,
      line,
      status,
      candidates,
      chosen,
      needsMultiplier,
      qtyInUnits: computeQty(base),
      warnings: computeWarnings(base),
    };
  });
}

function recalc(row: ImportRow): ImportRow {
  return { ...row, qtyInUnits: computeQty(row), warnings: computeWarnings(row) };
}

/** Ręczny wybór/potwierdzenie wariantu. Bez mnożnika (opakowanie zbiorcze) wiersz zostaje ask. */
export function chooseVariant(row: ImportRow, chosen: VariantRef): ImportRow {
  const status: ImportStatus =
    row.needsMultiplier && !isPositiveInt(row.multiplier) ? "ask" : "matched";
  return { ...row, chosen, status, ambiguous: undefined };
}

/**
 * Mnożnik NIE potwierdza dopasowania: gotowość wymaga dwóch osobnych decyzji
 * (poprawny mnożnik + potwierdzone dopasowanie). Wyczyszczenie mnożnika cofa 'matched' do 'ask'.
 */
export function setMultiplier(row: ImportRow, multiplier: number): ImportRow {
  const next = recalc({ ...row, multiplier });
  if (next.status === "matched" && !isPositiveInt(multiplier)) return { ...next, status: "ask" };
  return next;
}

export function markSkip(row: ImportRow): ImportRow {
  return { ...row, status: "skip" };
}

/** Produkt nowy (nie ma go w katalogu) — zapis dostawy go nie obejmuje, trafi do Etapu 5. */
export function markNew(row: ImportRow): ImportRow {
  return { ...row, status: "new", chosen: undefined, draft: row.draft ?? defaultDraft(row.line) };
}

export function setDraft(row: ImportRow, patch: Partial<NewProductDraft>): ImportRow {
  const draft = { ...(row.draft ?? defaultDraft(row.line)), ...patch };
  // zmiana nazwy unieważnia wcześniejsze potwierdzenie „to nie duplikat"
  if (patch.name !== undefined && patch.dupConfirmed === undefined) draft.dupConfirmed = false;
  return { ...row, draft };
}

/**
 * Ostrzeżenie, gdy nazwa/EAN nowego produktu wygląda na już istniejący w katalogu
 * (ten sam EAN albo dopasowanie high/ask po nazwie). null = nic podejrzanego.
 */
export function duplicateWarning(row: ImportRow, catalog: Product[]): string | null {
  if (row.status !== "new" || !row.draft) return null;
  const ean = row.line.ean?.trim() || extractEan(row.draft.name);
  const byEan = ean ? catalog.find((p) => extractEan(p.name) === ean) : undefined;
  if (byEan) return `EAN ${ean} jest już w katalogu: ${byEan.name}`;
  const top = rankMatches({ name: row.draft.name }, catalog, 1)[0];
  if (top && top.confidence !== "none") {
    const p = catalog.find((c) => c.productId === top.productId);
    return `Podobny produkt już jest w katalogu: ${p?.name ?? top.productId}`;
  }
  return null;
}

/** Nowy produkt gotowy do pliku aktualizacji: komplet danych, cena > 0, VAT, stan z faktury, duplikat potwierdzony. */
export function newProductReady(row: ImportRow, catalog: Product[]): boolean {
  const d = row.draft;
  if (row.status !== "new" || !d) return false;
  if (!d.name.trim() || !(typeof d.price === "number" && d.price > 0) || !d.vatRate) return false;
  if (!isPositiveInt(row.qtyInUnits) || row.warnings.length > 0) return false;
  return duplicateWarning(row, catalog) === null || d.dupConfirmed;
}

/** Gotowe nowe produkty → NewProductItem (stan = ilość z faktury); ta sama nazwa sumuje stan. */
export function toNewProducts(rows: ImportRow[], catalog: Product[]): NewProductItem[] {
  const map = new Map<string, NewProductItem>();
  for (const r of rows) {
    if (!newProductReady(r, catalog) || !r.draft) continue;
    const name = r.draft.name.trim();
    const cur = map.get(name);
    if (cur) cur.stock += r.qtyInUnits;
    else {
      const ean = r.line.ean?.trim() || extractEan(name) || undefined;
      map.set(name, {
        name,
        ...(ean ? { ean } : {}),
        price: r.draft.price!,
        stock: r.qtyInUnits,
        vatRate: r.draft.vatRate!,
      });
    }
  }
  return [...map.values()];
}

export interface ImportExpiryBatch {
  expiryDate: string;
  qty: number;
  note: string;
}

/** Partie z datą ważności dla wiersza gotowego (pewne dopasowanie); inaczej pusta lista. */
export function expiryBatchesFor(row: ImportRow): ImportExpiryBatch[] {
  if (!rowReady(row)) return [];
  const mult = row.needsMultiplier ? (row.multiplier ?? 1) : (row.line.unitsPerPack ?? 1);
  return (row.line.batches ?? [])
    .filter((b) => /^\d{4}-\d{2}-\d{2}$/.test(b.expiry) && Number.isFinite(b.qty) && b.qty > 0)
    .map((b) => ({ expiryDate: b.expiry, qty: b.qty * mult, note: `partia ${b.batch}` }));
}

/** Adapter parsera PDF (src/model/invoice.ts) → wejście importu. */
export function parsedInvoiceToImport(inv: ParsedInvoice): ParsedImport {
  return {
    invoiceNo: inv.invoiceNo,
    supplier: inv.supplier,
    issueDate: inv.issueDate,
    errors: [],
    warnings: inv.warnings,
    lines: inv.lines.map((l) => ({
      name: l.name,
      ...(l.ean ? { ean: l.ean } : {}),
      qty: l.qty,
      unit: l.unit,
      netUnit: l.netUnit,
      vatRate: l.vatRate,
      needsUnitConversion: l.needsUnitConversion,
      ...(l.unitsPerPack !== undefined ? { unitsPerPack: l.unitsPerPack } : {}),
      ...(l.batches.length ? { batches: l.batches } : {}),
    })),
  };
}

/** Wiersz można zapisać do ledgera: potwierdzony wariant, poprawna ilość, bez ostrzeżeń. */
export function rowReady(row: ImportRow): boolean {
  return (
    row.status === "matched" &&
    row.chosen !== undefined &&
    isPositiveInt(row.qtyInUnits) &&
    row.warnings.length === 0
  );
}

export interface VariantQty extends VariantRef {
  qty: number;
}

/** Suma ilości gotowych wierszy per wariant (np. 24 + 48 tego samego EAN = 72). */
export function groupByVariant(rows: ImportRow[]): VariantQty[] {
  const map = new Map<string, VariantQty>();
  for (const r of rows) {
    if (!rowReady(r) || !r.chosen) continue;
    const key = `${r.chosen.productId}::${r.chosen.presentationId}`;
    const cur = map.get(key);
    if (cur) cur.qty += r.qtyInUnits;
    else map.set(key, { ...r.chosen, qty: r.qtyInUnits });
  }
  return [...map.values()];
}

export interface ParsedImport {
  lines: ImportLine[];
  errors: string[];
  /** Ostrzeżenia parsera faktury (sumy, ilości, nierozpoznany wiersz) — blokują zapis do potwierdzenia. */
  warnings?: string[];
  invoiceNo?: string;
  supplier?: string;
  issueDate?: string;
}

/** Kropka + dokładnie 3 cyfry (np. „1.000") to tysiące albo ułamek — nie zgadujemy. */
const AMBIGUOUS_DOT = /\.\d{3}(?!\d)/;

function ambiguousQty(raw: unknown): string | null {
  return typeof raw === "string" && AMBIGUOUS_DOT.test(raw.trim())
    ? `niejednoznaczna liczba "${raw.trim()}" — użyj 1000 lub 1,000`
    : null;
}

function toLine(o: unknown, where: string, errors: string[]): ImportLine | null {
  const r = o as Record<string, unknown> | null;
  const amb = ambiguousQty(r?.qty);
  if (amb) {
    errors.push(`${where}: ${amb}`);
    return null;
  }
  const qty = typeof r?.qty === "number" ? r.qty : Number(String(r?.qty ?? "").replace(",", "."));
  if (!r || typeof r.name !== "string" || !r.name.trim() || r.qty === undefined || !Number.isFinite(qty)) {
    errors.push(`${where}: brak nazwy lub ilości`);
    return null;
  }
  return { ...(r as object), name: r.name, qty } as ImportLine;
}

/** Wklejony tekst: JSON (ImportLine[] albo {invoiceNo,supplier,issueDate,lines}) lub CSV „EAN;nazwa;ilość". */
export function parseImportText(text: string): ParsedImport {
  const errors: string[] = [];
  const t = text.trim();
  if (t.startsWith("[") || t.startsWith("{")) {
    let data: unknown;
    try {
      data = JSON.parse(t);
    } catch (e) {
      return { lines: [], errors: [`niepoprawny JSON: ${(e as Error).message}`] };
    }
    const obj = Array.isArray(data) ? null : (data as Record<string, unknown>);
    const arr = Array.isArray(data) ? data : obj && Array.isArray(obj.lines) ? obj.lines : null;
    if (!arr) return { lines: [], errors: ["JSON bez listy pozycji"] };
    const lines: ImportLine[] = [];
    arr.forEach((o, i) => {
      const l = toLine(o, `pozycja ${i + 1}`, errors);
      if (l) lines.push(l);
    });
    const str = (k: string) => (typeof obj?.[k] === "string" ? (obj[k] as string) : undefined);
    return { lines, errors, invoiceNo: str("invoiceNo"), supplier: str("supplier"), issueDate: str("issueDate") };
  }
  const lines: ImportLine[] = [];
  t.split(/\r?\n/).forEach((raw, i) => {
    if (!raw.trim()) return;
    const cols = raw.split(/[;\t]/).map((c) => c.trim());
    if (cols.length < 3) {
      errors.push(`linia ${i + 1}: oczekiwano EAN;nazwa;ilość`);
      return;
    }
    const [ean, name, q] = cols;
    const amb = ambiguousQty(q);
    if (amb) {
      errors.push(`linia ${i + 1}: ${amb}`);
      return;
    }
    const qty = Number(q.replace(",", "."));
    if (i === 0 && !Number.isFinite(qty) && !/^\d{8,14}$/.test(ean)) return; // nagłówek
    if (!name || q === "" || !Number.isFinite(qty)) {
      errors.push(`linia ${i + 1}: niepoprawna nazwa lub ilość`);
      return;
    }
    lines.push(ean ? { ean, name, qty } : { name, qty });
  });
  return { lines, errors };
}


// ───────────────────────── data, duplikaty faktur, batchId ─────────────────────────

/** Data przyjęcia towaru (YYYY-MM-DD) → ISO z południem lokalnym; pusta/niepoprawna → null. */
export function parseDeliveryDate(day: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const [y, m, dd] = day.split("-").map(Number);
  const d = new Date(y, m - 1, dd, 12);
  // odrzuca daty „z przelewem" (np. 2026-13-45 albo 2026-02-31)
  if (d.getFullYear() !== y || d.getMonth() !== m - 1 || d.getDate() !== dd) return null;
  return d.toISOString();
}

/** Dzień kalendarzowy (YYYY-MM-DD) w strefie lokalnej — domyślna data przyjęcia to „dziś” tutaj, nie w UTC. */
export function localDay(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/**
 * Ostrzeżenie, gdy data przyjęcia jest sprzed ostatniego snapshotu (dostawa nie wejdzie do
 * rozbieżności księgowej). Porównujemy DNI lokalnie: dostawa z dziś po wieczornym snapshocie
 * nie dostaje ostrzeżenia (wcześniej dzień liczony jako 12:00 zawsze był „przed” snapshotem z 19:00).
 */
export function dateBeforeSnapshotWarning(day: string, report: ReportState): string | null {
  if (!parseDeliveryDate(day)) return null;
  let last = "";
  for (const e of report.ledger) if (e.type === "SNAPSHOT" && e.at > last) last = e.at;
  if (!last) return null;
  const snapDay = localDay(new Date(last));
  if (day >= snapDay) return null;
  return `Data jest sprzed ostatniego snapshotu (${snapDay}) — taka dostawa nie wejdzie do rozbieżności księgowej, bo stan ze snapshotu już ją zawiera.`;
}

const norm = (x: string | undefined) => (x ?? "").trim().toLowerCase();

/** Wspólna normalizacja dostawcy: trim, małe litery, scalone spacje. */
export function normSupplier(x: string | undefined): string {
  return (x ?? "").trim().toLowerCase().replace(/\s+/g, " ");
}

/** Wcześniejsze zdarzenia DELIVERY tej samej faktury: ten sam numer i ten sam (znormalizowany) dostawca. */
export function findInvoiceDuplicates(
  ledger: LedgerEvent[],
  invoiceNo: string,
  supplier: string,
): LedgerEvent[] {
  const no = norm(invoiceNo);
  if (!no) return [];
  const sup = normSupplier(supplier);
  return ledger.filter(
    (e) => e.type === "DELIVERY" && norm(e.invoiceNo) === no && normSupplier(e.supplier) === sup,
  );
}

/** Kolejny wolny batchId dla tej bazy: pierwszy zapis = baza, kolejne „baza#2", „baza#3"… */
export function nextBatchId(ledger: LedgerEvent[], base: string): string {
  const used = new Set(ledger.filter((e) => e.batchId).map((e) => e.batchId as string));
  if (!used.has(base)) return base;
  let n = 2;
  while (used.has(`${base}#${n}`)) n++;
  return `${base}#${n}`;
}

export interface LedgerBatch {
  batchId: string;
  invoiceNo: string;
  supplier: string;
  /** Najwcześniejsza data przyjęcia zdarzeń partii (ISO). */
  at: string;
  /** Ilości per wariant po odjęciu cofnięć (bez pozycji o ilości ≤ 0). */
  items: VariantQty[];
}

/**
 * Partie dostaw z ledgera — grupowane po batchId (NIGDY po numerze faktury). Cofnięcia
 * (ADJUSTMENT z batchId i voidsEventId) odejmują ilości; partia bez pozostałych pozycji znika.
 */
export function batchesFromLedger(ledger: LedgerEvent[]): LedgerBatch[] {
  const map = new Map<string, LedgerBatch & { sums: Map<string, VariantQty> }>();
  const add = (e: LedgerEvent, qty: number) => {
    const id = e.batchId as string;
    let b = map.get(id);
    if (!b) {
      b = { batchId: id, invoiceNo: e.invoiceNo ?? "", supplier: e.supplier ?? "", at: e.at, items: [], sums: new Map() };
      map.set(id, b);
    }
    if (e.at < b.at) b.at = e.at;
    const k = `${e.productId}::${e.presentationId}`;
    const cur = b.sums.get(k);
    if (cur) cur.qty += qty;
    else b.sums.set(k, { productId: e.productId, presentationId: e.presentationId, qty });
  };
  for (const e of ledger) if (e.type === "DELIVERY" && e.batchId) add(e, e.qty);
  for (const e of ledger) if (e.type === "ADJUSTMENT" && e.batchId && e.voidsEventId && map.has(e.batchId)) add(e, e.qty);
  const out: LedgerBatch[] = [];
  for (const { sums, ...b } of map.values()) {
    const items = [...sums.values()].filter((i) => i.qty > 0);
    if (items.length > 0) out.push({ ...b, items });
  }
  return out;
}

function fnv1a(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/**
 * Deterministyczny batchId: dostawca + numer faktury + krótki hash zestawu pozycji i ilości
 * (bez czasu, kolejność pozycji bez znaczenia). Ta sama faktura daje ten sam id, więc bookmarklet
 * rozpozna ponowny zapis. Nowe produkty NIE wchodzą do hasha, żeby plik dało się odtworzyć z ledgera.
 */
export function invoiceBatchId(supplier: string, invoiceNo: string, items: VariantQty[]): string {
  const canon = items
    .map((i) => `${i.productId}::${i.presentationId}:${i.qty}`)
    .sort()
    .join("|");
  const slug = (x: string) => x.trim().replace(/\s+/g, "_").replace(/[^\w.\-/]/g, "");
  const parts = [slug(supplier), slug(invoiceNo)].filter(Boolean);
  return ["dostawa", ...parts, fnv1a(canon)].join("-");
}
