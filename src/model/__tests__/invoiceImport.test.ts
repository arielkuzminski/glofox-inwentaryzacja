import { describe, it, expect } from "vitest";
import {
  buildImportRows,
  chooseVariant,
  groupByVariant,
  markNew,
  markSkip,
  parseImportText,
  rowReady,
  setMultiplier,
  type ImportLine,
} from "../invoiceImport";
import type { Product } from "../types";

const mk = (id: string, name: string): Product => ({
  productId: id,
  name,
  presentations: [{ presentationId: "v-" + id, name: "", stock: 5, price: 10 }],
});
const catalog: Product[] = [
  mk("whey", "6PAK 80 WHEY PROTEIN 908G BANANA 5902811811392"),
  mk("d3", "6PAK EL D3 2000 IU  90cap 5902811812566"),
  mk("woda", "WODA 5901234567890"),
];

describe("buildImportRows — statusy z pewności dopasowania", () => {
  it("high → matched z wybranym wariantem", () => {
    const [r] = buildImportRows([{ name: "6PAK 80 WHEY PROTEIN 908g BANANA", qty: 3 }], catalog);
    expect(r.status).toBe("matched");
    expect(r.chosen).toEqual({ productId: "whey", presentationId: "v-whey" });
    expect(r.qtyInUnits).toBe(3);
    expect(r.warnings).toEqual([]);
    expect(r.candidates.length).toBeLessThanOrEqual(5);
  });
  it("ask → ask (z podpowiedzią), none → new bez wyboru", () => {
    const [a, n] = buildImportRows(
      [
        { name: "6PAK D3 2000 IU 90cap", qty: 2 },
        { name: "SHAKER 6PAK", qty: 1 },
      ],
      catalog,
    );
    expect(a.status).toBe("ask");
    expect(a.chosen?.productId).toBe("d3");
    expect(n.status).toBe("new");
    expect(n.chosen).toBeUndefined();
  });
  it("EAN na fakturze → matched po EAN", () => {
    const [r] = buildImportRows([{ name: "cokolwiek", ean: "5901234567890", qty: 4 }], catalog);
    expect(r.status).toBe("matched");
    expect(r.chosen?.productId).toBe("woda");
  });
});

describe("wiersze tego samego EAN zostają osobne, sumują się w groupByVariant", () => {
  const lines: ImportLine[] = [
    { name: "WODA", ean: "5901234567890", qty: 24, netUnit: 0.31 },
    { name: "WODA", ean: "5901234567890", qty: 48, netUnit: 3.14 },
  ];
  it("2 wiersze w tabeli, 72 w grupie", () => {
    const rows = buildImportRows(lines, catalog);
    expect(rows).toHaveLength(2);
    expect(groupByVariant(rows)).toEqual([
      { productId: "woda", presentationId: "v-woda", qty: 72 },
    ]);
  });
});

describe("opakowania zbiorcze", () => {
  it("Karton → ask z wymaganym mnożnikiem; do czasu podania brak zapisu", () => {
    const [r] = buildImportRows(
      [{ name: "6PAK 80 WHEY PROTEIN 908g BANANA", qty: 2, unit: "Karton" }],
      catalog,
    );
    expect(r.status).toBe("ask");
    expect(r.needsMultiplier).toBe(true);
    expect(rowReady(r)).toBe(false);
    expect(groupByVariant([r])).toEqual([]);
  });
  it("needsUnitConversion działa jak Karton; po podaniu mnożnika qtyInUnits = qty*mnożnik i wiersz jest gotowy", () => {
    const [r0] = buildImportRows(
      [{ name: "6PAK 80 WHEY PROTEIN 908g BANANA", qty: 2, needsUnitConversion: true }],
      catalog,
    );
    expect(r0.needsMultiplier).toBe(true);
    const r = setMultiplier(r0, 12);
    expect(r.qtyInUnits).toBe(24);
    expect(r.status).toBe("matched");
    expect(rowReady(r)).toBe(true);
    expect(groupByVariant([r])[0].qty).toBe(24);
  });
  it("mnożnik niecałkowity lub ≤0 jest odrzucany (wiersz niegotowy)", () => {
    const [r0] = buildImportRows(
      [{ name: "6PAK 80 WHEY PROTEIN 908g BANANA", qty: 2, unit: "Zgrzewka" }],
      catalog,
    );
    expect(rowReady(setMultiplier(r0, 0))).toBe(false);
    expect(rowReady(setMultiplier(r0, 1.5))).toBe(false);
  });
});

describe("ostrzeżenia i ręczne zmiany", () => {
  it("ilość ≤0 lub niecałkowita → warning i brak gotowości", () => {
    const rows = buildImportRows(
      [
        { name: "6PAK 80 WHEY PROTEIN 908g BANANA", qty: 0 },
        { name: "6PAK 80 WHEY PROTEIN 908g BANANA", qty: 1.5 },
      ],
      catalog,
    );
    for (const r of rows) {
      expect(r.warnings.length).toBeGreaterThan(0);
      expect(rowReady(r)).toBe(false);
    }
  });
  it("chooseVariant potwierdza ask; markSkip/markNew wyłączają z zapisu", () => {
    const [a] = buildImportRows([{ name: "6PAK D3 2000 IU 90cap", qty: 2 }], catalog);
    expect(rowReady(a)).toBe(false); // ask nie jest gotowy bez potwierdzenia
    const c = chooseVariant(a, { productId: "d3", presentationId: "v-d3" });
    expect(c.status).toBe("matched");
    expect(rowReady(c)).toBe(true);
    expect(rowReady(markSkip(c))).toBe(false);
    expect(markSkip(c).status).toBe("skip");
    expect(markNew(c).status).toBe("new");
    expect(markNew(c).chosen).toBeUndefined();
    expect(groupByVariant([markSkip(c)])).toEqual([]);
  });
  it("chooseVariant na wierszu Karton bez mnożnika zostaje ask", () => {
    const [r] = buildImportRows([{ name: "x", qty: 1, unit: "Karton" }], catalog);
    const c = chooseVariant(r, { productId: "whey", presentationId: "v-whey" });
    expect(c.status).toBe("ask");
  });
});

describe("parseImportText", () => {
  it("CSV EAN;nazwa;ilość (z nagłówkiem, przecinek dziesiętny, puste linie)", () => {
    const r = parseImportText("EAN;nazwa;ilość\n5901234567890;Woda;24\n\n;Shaker 6PAK;3,0\n");
    expect(r.errors).toEqual([]);
    expect(r.lines).toEqual([
      { ean: "5901234567890", name: "Woda", qty: 24 },
      { name: "Shaker 6PAK", qty: 3 },
    ]);
  });
  it("JSON: tablica ImportLine[] i obiekt z nagłówkiem faktury", () => {
    const arr = parseImportText('[{"name":"A","qty":2}]');
    expect(arr.lines).toEqual([{ name: "A", qty: 2 }]);
    const obj = parseImportText('{"invoiceNo":"FS 363","supplier":"Trec","lines":[{"name":"A","qty":2}]}');
    expect(obj.invoiceNo).toBe("FS 363");
    expect(obj.supplier).toBe("Trec");
    expect(obj.lines).toHaveLength(1);
  });
  it("błędne linie trafiają do errors, reszta się wczytuje", () => {
    const r = parseImportText("5901234567890;Woda;abc\n5901234567891;Cola;2");
    expect(r.lines).toHaveLength(1);
    expect(r.errors).toHaveLength(1);
    expect(parseImportText("[nie json").errors.length).toBeGreaterThan(0);
  });
});
