import type { Product } from "./types";

/**
 * Audyt VAT katalogu (tylko odczyt) na polach `vatRate`/`vatError` z bookmarkletu
 * glofox-grab (źródło: price-breakdown).
 */

/**
 * Produkty, które z natury nie mają VAT (kaucje). Porównanie po znormalizowanej
 * nazwie (małe litery, bez diakrytyków, bez EAN i [k]) — rozszerzaj tutaj.
 */
export const VAT_EXEMPT_NAMES = ["kaucja plastik", "kaucja puszka", "kaucja szklo"];

export interface VatItemRef {
  productId: string;
  name: string;
}

export interface VatAuditResult {
  /** vatRate === null bez błędu: Glofox mówi, że produkt nie ma VAT. */
  withoutVat: VatItemRef[];
  /** stawka (%) → liczba produktów. */
  withVat: Record<number, number>;
  /** vatError albo brak pola (stary snapshot) — nie wiemy, jaki jest VAT. */
  unknown: VatItemRef[];
  /** Wyjątki bez VAT (kaucje) — poza audytem. */
  exceptions: VatItemRef[];
  /** Produkty ze stawką z wcześniejszego snapshotu (vatStale) — liczone też w withVat/withoutVat. */
  stale: VatItemRef[];
}

function normalize(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ł/gi, "l")
    .toLowerCase()
    .replace(/(?<!\d)\d{8,14}(?!\d)/g, " ")
    .replace(/\[k\]|\(k\)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isVatExempt(name: string): boolean {
  return VAT_EXEMPT_NAMES.includes(normalize(name));
}

export function auditVat(catalog: Product[]): VatAuditResult {
  const out: VatAuditResult = { withoutVat: [], withVat: {}, unknown: [], exceptions: [], stale: [] };
  for (const p of catalog) {
    const ref = { productId: p.productId, name: p.name };
    if (isVatExempt(p.name)) out.exceptions.push(ref);
    else if (p.vatError || p.vatRate === undefined) out.unknown.push(ref);
    else {
      if (p.vatRate === null) out.withoutVat.push(ref);
      else out.withVat[p.vatRate] = (out.withVat[p.vatRate] ?? 0) + 1;
      if (p.vatStale) out.stale.push(ref);
    }
  }
  return out;
}
