import { describe, it, expect } from "vitest";
import { validateNewProduct, withNewProducts, STOCK_UPDATE_KIND } from "../stockUpdate";
import type { NewProductItem, StockUpdateFile } from "../stockUpdate";

const ok: NewProductItem = {
  name: "5902114060077 6PAK CITRULLINE 450g JAR LEMON",
  price: 54,
  stock: 1,
  vatRate: 8,
};

describe("validateNewProduct", () => {
  it("akceptuje poprawny produkt", () => {
    expect(validateNewProduct(ok)).toEqual([]);
  });
  it("wymaga nazwy, ceny > 0, stawki 5/8/23 i stanu całkowitego ≥ 0", () => {
    expect(validateNewProduct({ ...ok, name: "  " })).toContain("brak nazwy");
    expect(validateNewProduct({ ...ok, price: 0 })).toContain("cena sprzedaży musi być > 0");
    expect(validateNewProduct({ ...ok, vatRate: 7 as unknown as 8 })).toContain("stawka VAT musi być 5, 8 albo 23");
    expect(validateNewProduct({ ...ok, stock: 1.5 })).toContain("stan musi być liczbą całkowitą ≥ 0");
  });
  it("EAN, jeśli podany, ma 8–14 cyfr", () => {
    expect(validateNewProduct({ ...ok, ean: "123" })).toContain("EAN musi mieć 8–14 cyfr");
    expect(validateNewProduct({ ...ok, ean: "5902114060077" })).toEqual([]);
  });
});

describe("withNewProducts", () => {
  const base: StockUpdateFile = {
    kind: STOCK_UPDATE_KIND,
    schemaVersion: 2,
    createdAt: "2026-11-16T20:00:00Z",
    snapshotSource: "",
    items: [],
  };
  it("dokleja poprawne nowe produkty i zwraca błędy dla niepoprawnych", () => {
    const r = withNewProducts(base, [ok, { ...ok, name: "", price: -1 }]);
    expect(r.file.newProducts).toEqual([ok]);
    expect(r.file.schemaVersion).toBe(2);
    expect(r.rejected).toHaveLength(1);
    expect(r.rejected[0].errors).toContain("brak nazwy");
  });
  it("podnosi schemaVersion do 2, gdy plik był ze spisu", () => {
    const r = withNewProducts({ ...base, schemaVersion: 1 }, [ok]);
    expect(r.file.schemaVersion).toBe(2);
  });
});
