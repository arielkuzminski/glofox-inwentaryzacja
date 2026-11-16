import { describe, it, expect } from "vitest";
import type { Product } from "../types";
import { auditVat, VAT_EXEMPT_NAMES } from "../vatAudit";

let n = 0;
function p(name: string, vat?: Partial<Pick<Product, "vatRate" | "vatName" | "vatError">>): Product {
  n += 1;
  return { productId: `P${n}`, name, presentations: [], ...vat };
}

describe("auditVat", () => {
  it("pusty katalog", () => {
    expect(auditVat([])).toEqual({ withoutVat: [], withVat: {}, unknown: [], exceptions: [], stale: [] });
  });

  it("liczy produkty po stawkach", () => {
    const r = auditVat([
      p("A", { vatRate: 23, vatName: "VAT 23%" }),
      p("B", { vatRate: 23, vatName: "VAT 23%" }),
      p("C", { vatRate: 8, vatName: "VAT 8%" }),
      p("D", { vatRate: 5, vatName: "VAT 5%" }),
    ]);
    expect(r.withVat).toEqual({ 23: 2, 8: 1, 5: 1 });
    expect(r.withoutVat).toEqual([]);
    expect(r.unknown).toEqual([]);
  });

  it("vatRate null bez błędu = produkt bez VAT", () => {
    const x = p("Bez VAT", { vatRate: null, vatName: null });
    expect(auditVat([x]).withoutVat.map((i) => i.productId)).toEqual([x.productId]);
  });

  it("vatError i brak pola to „brak danych”, a nie „bez VAT”", () => {
    const err = p("Błąd", { vatRate: null, vatName: null, vatError: true });
    const stary = p("Stary snapshot");
    const r = auditVat([err, stary]);
    expect(r.unknown.map((i) => i.productId)).toEqual([err.productId, stary.productId]);
    expect(r.withoutVat).toEqual([]);
  });

  it("kaucje to wyjątki — nie trafiają do „bez VAT” ani „brak danych”", () => {
    const k1 = p("Kaucja plastik", { vatRate: null, vatName: null });
    const k2 = p("5900000000011 KAUCJA SZKŁO [k]", { vatRate: null, vatName: null });
    const k3 = p("Kaucja puszka"); // bez danych o VAT
    const r = auditVat([k1, k2, k3]);
    expect(r.exceptions).toHaveLength(3);
    expect(r.withoutVat).toEqual([]);
    expect(r.unknown).toEqual([]);
  });

  it("lista wyjątków jest stałą do rozszerzania", () => {
    expect(VAT_EXEMPT_NAMES).toEqual(["kaucja plastik", "kaucja puszka", "kaucja szklo"]);
  });

  it("stawki z wcześniejszego snapshotu (vatStale) są liczone normalnie, a dodatkowo wymienione w stale", () => {
    const a = p("Stara", { vatRate: 23, vatName: "VAT 23%", vatStale: true });
    const b = p("Świeża", { vatRate: 8, vatName: "VAT 8%" });
    const c = p("Bez VAT stary", { vatRate: null, vatName: null, vatStale: true });
    const r = auditVat([a, b, c]);
    expect(r.withVat).toEqual({ 23: 1, 8: 1 });
    expect(r.withoutVat.map((i) => i.productId)).toEqual([c.productId]);
    expect(r.stale.map((i) => i.productId)).toEqual([a.productId, c.productId]);
  });
});
