// Import faktury dostawy: pozycje faktury → wiersze tabeli z dopasowaniem do katalogu.
// Czyste funkcje (stan → nowy stan). Własny minimalny typ wejścia — adapter z parsera PDF
// (src/model/invoice.ts) dopinany osobno.
import { rankMatches, type Match } from "./match";
import type { Product } from "./types";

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
  batches?: ImportBatch[];
}

export type ImportStatus = "matched" | "ask" | "new" | "skip";

export interface VariantRef {
  productId: string;
  presentationId: string;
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
}

const BULK_UNIT = /^(karton|zgrzewka)$/i;

function isPositiveInt(n: number | undefined): n is number {
  return n !== undefined && Number.isInteger(n) && n > 0;
}

function computeQty(row: Pick<ImportRow, "line" | "needsMultiplier" | "multiplier">): number {
  if (!row.needsMultiplier) return row.line.qty;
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

export function buildImportRows(lines: ImportLine[], catalog: Product[]): ImportRow[] {
  return lines.map((line, id) => {
    const candidates = rankMatches({ name: line.name, ean: line.ean }, catalog, 5);
    const top = candidates[0];
    const needsMultiplier = Boolean(line.needsUnitConversion) || BULK_UNIT.test((line.unit ?? "").trim());
    let status: ImportStatus;
    let chosen: VariantRef | undefined;
    if (top && top.confidence !== "none") {
      status = top.confidence === "high" ? "matched" : "ask";
      chosen = { productId: top.productId, presentationId: top.presentationId };
    } else status = "new";
    if (needsMultiplier && status === "matched") status = "ask";
    const base = { line, needsMultiplier, multiplier: undefined };
    return {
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
  return { ...row, chosen, status };
}

export function setMultiplier(row: ImportRow, multiplier: number): ImportRow {
  const next = recalc({ ...row, multiplier });
  if (next.status === "ask" && next.chosen && isPositiveInt(multiplier) && row.needsMultiplier) {
    // Człowiek świadomie podał mnożnik dla wybranego wariantu — to też potwierdzenie.
    return { ...next, status: "matched" };
  }
  if (next.status === "matched" && !isPositiveInt(multiplier)) return { ...next, status: "ask" };
  return next;
}

export function markSkip(row: ImportRow): ImportRow {
  return { ...row, status: "skip" };
}

/** Produkt nowy (nie ma go w katalogu) — zapis dostawy go nie obejmuje, trafi do Etapu 5. */
export function markNew(row: ImportRow): ImportRow {
  return { ...row, status: "new", chosen: undefined };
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
  invoiceNo?: string;
  supplier?: string;
  issueDate?: string;
}

function toLine(o: unknown, where: string, errors: string[]): ImportLine | null {
  const r = o as Record<string, unknown> | null;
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
