// Szybki spis na telefonie: skan kodu → produkt → doliczenie policzonej ilości.
// Czyste funkcje, bez I/O. Zapis idzie tym samym PHYSICAL_COUNT co spis na komputerze,
// więc komputer po scaleniu pliku widzi go bez żadnych zmian.

import { extractEan } from "./match";
import {
  genId,
  physicalCountMap,
  recordPhysicalCount,
  snapshotMetas,
  snapshotStockMap,
} from "./ledger";
import { ReportState, UnmatchedCount, variantKey } from "./types";

export interface QuickVariant {
  productId: string;
  presentationId: string;
  productName: string;
  presentationName: string;
  /** Stan wg Glofox w snapshocie sesji. */
  systemStock: number;
}

/** Sesja szybkiego spisu = najnowszy snapshot (jak domyślny wybór w AuditView). */
export function latestSnapshotSource(report: ReportState): string | null {
  const metas = snapshotMetas(report.ledger);
  return metas.length ? metas[metas.length - 1].source : null;
}

/** Same cyfry bez wiodących zer: UPC-A (12) i EAN-13 z zerem z przodu to ten sam kod. */
function normCode(code: string): string {
  return code.replace(/^0+/, "");
}

/** Odcina EAN z nazwy — na telefonie liczy się czytelna nazwa, nie 13 cyfr. */
export function displayName(name: string): string {
  const ean = extractEan(name);
  return (ean ? name.replace(ean, "") : name).replace(/\s+/g, " ").trim();
}

/**
 * Warianty z snapshotu sesji pasujące do kodu. Same cyfry (8–14) → ścisłe dopasowanie
 * EAN wbitego w nazwę; cokolwiek innego → szukanie po słowach nazwy (wszystkie muszą trafić).
 * Produkty spoza snapshotu sesji są pomijane: nie mają stanu, a plik aktualizacji Glofoxa
 * i tak by je pominął — trafiają na listę nieznanych kodów.
 */
export function findByCode(
  report: ReportState,
  source: string,
  input: string,
): QuickVariant[] {
  const term = input.trim();
  if (!term) return [];
  const stock = snapshotStockMap(report.ledger, source);
  const isCode = /^\d{8,14}$/.test(term);
  const words = term.toLowerCase().split(/\s+/);

  const out: QuickVariant[] = [];
  for (const p of report.catalog) {
    let hit: boolean;
    if (isCode) {
      const ean = extractEan(p.name);
      hit = ean !== null && normCode(ean) === normCode(term);
    } else {
      const hay = p.name.toLowerCase();
      hit = words.every((w) => hay.includes(w));
    }
    if (!hit) continue;
    for (const pres of p.presentations) {
      const key = variantKey(p.productId, pres.presentationId);
      if (!stock.has(key)) continue;
      out.push({
        productId: p.productId,
        presentationId: pres.presentationId,
        productName: p.name,
        presentationName: pres.name,
        systemStock: stock.get(key) ?? 0,
      });
    }
  }
  return out.sort((a, b) => a.productName.localeCompare(b.productName));
}

/** Dotychczas policzona ilość wariantu w sesji; null = jeszcze nie liczony. */
export function countedSoFar(
  report: ReportState,
  source: string,
  productId: string,
  presentationId: string,
): number | null {
  return physicalCountMap(report.ledger, source).get(variantKey(productId, presentationId)) ?? null;
}

/**
 * Dolicza `add` sztuk do dotychczasowego spisu wariantu (półka + magazynek).
 * Zapisuje SUMĘ jako PHYSICAL_COUNT (wartość absolutna, latest wins).
 */
export function addCount(
  report: ReportState,
  input: { productId: string; presentationId: string; add: number; snapshotSource: string; at?: string },
): ReportState {
  const prev = countedSoFar(report, input.snapshotSource, input.productId, input.presentationId) ?? 0;
  return recordPhysicalCount(report, {
    productId: input.productId,
    presentationId: input.presentationId,
    count: prev + input.add,
    snapshotSource: input.snapshotSource,
    at: input.at,
  });
}

/** Zapisuje doliczenie dla kodu spoza snapshotu (wpis ujemny = korekta). */
export function addUnmatched(
  report: ReportState,
  input: { code: string; qty: number; snapshotSource: string; at?: string },
): ReportState {
  const entry: UnmatchedCount = {
    id: genId("unm"),
    code: input.code.trim(),
    qty: input.qty,
    at: input.at ?? new Date().toISOString(),
    snapshotSource: input.snapshotSource,
  };
  return { ...report, unmatchedCounts: [...(report.unmatchedCounts ?? []), entry] };
}

/** Suma doliczeń per nieznany kod w sesji (pomija kody zsumowane do zera). */
export function unmatchedTotals(
  report: ReportState,
  source: string,
): Array<{ code: string; qty: number }> {
  const sums = new Map<string, number>();
  for (const u of report.unmatchedCounts ?? []) {
    if (u.snapshotSource !== source) continue;
    sums.set(u.code, (sums.get(u.code) ?? 0) + u.qty);
  }
  return [...sums.entries()]
    .filter(([, qty]) => qty !== 0)
    .map(([code, qty]) => ({ code, qty }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

/** Postęp sesji: ile wariantów snapshotu ma już spis. */
export function quickProgress(
  report: ReportState,
  source: string,
): { counted: number; total: number } {
  const stock = snapshotStockMap(report.ledger, source);
  const counts = physicalCountMap(report.ledger, source);
  let counted = 0;
  for (const key of stock.keys()) if (counts.has(key)) counted += 1;
  return { counted, total: stock.size };
}
