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

import {
  defaultDraft,
  duplicateWarning,
  expiryBatchesFor,
  newProductReady,
  parsedInvoiceToImport,
  setDraft,
  toNewProducts,
} from "../invoiceImport";
import { parseInvoiceText } from "../invoice";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

describe("nowy produkt (draft)", () => {
  it("domyślna nazwa: bez EAN sama nazwa, z EAN 'EAN NAZWA'; VAT z faktury tylko z {5,8,23}", () => {
    expect(defaultDraft({ name: "SHAKER 6PAK", qty: 1 }).name).toBe("SHAKER 6PAK");
    expect(defaultDraft({ name: "SHAKER 6PAK", ean: "5902811800123", qty: 1 }).name).toBe("5902811800123 SHAKER 6PAK");
    expect(defaultDraft({ name: "A", qty: 1, vatRate: 8 }).vatRate).toBe(8);
    expect(defaultDraft({ name: "A", qty: 1, vatRate: 7 }).vatRate).toBeUndefined();
  });
  it("buildImportRows zakłada draft dla 'new'; gotowość wymaga ceny > 0 i VAT", () => {
    const [r] = buildImportRows([{ name: "SHAKER 6PAK", qty: 4, vatRate: 23 }], catalog);
    expect(r.status).toBe("new");
    expect(r.draft?.vatRate).toBe(23);
    expect(newProductReady(r, catalog)).toBe(false); // brak ceny
    expect(newProductReady(setDraft(r, { price: 0 }), catalog)).toBe(false);
    const ok = setDraft(r, { price: 39.99 });
    expect(newProductReady(ok, catalog)).toBe(true);
    expect(newProductReady(setDraft(ok, { vatRate: undefined }), catalog)).toBe(false);
  });
  it("toNewProducts: stan = ilość z faktury, EAN wyciągnięty; tylko gotowe; nowy ≠ DELIVERY", () => {
    const rows = buildImportRows(
      [
        { name: "SHAKER 6PAK", ean: "5902811800123", qty: 4, vatRate: 23 },
        { name: "INNY NOWY", qty: 2, vatRate: 8 },
      ],
      catalog,
    ).map((r, i) => (i === 0 ? setDraft(r, { price: 39.99 }) : r));
    expect(toNewProducts(rows, catalog)).toEqual([
      { name: "5902811800123 SHAKER 6PAK", ean: "5902811800123", price: 39.99, stock: 4, vatRate: 23 },
    ]);
    expect(groupByVariant(rows)).toEqual([]);
  });
  it("ostrzega o duplikacie (EAN lub podobna nazwa) i wymaga potwierdzenia", () => {
    const [r] = buildImportRows([{ name: "ZUPEŁNIE NOWE", qty: 1, vatRate: 8 }], catalog);
    const dup = markNew(
      buildImportRows([{ name: "6PAK 80 WHEY PROTEIN 908g BANANA", qty: 2, vatRate: 8 }], catalog)[0],
    );
    const w = duplicateWarning(setDraft(dup, { price: 100 }), catalog);
    expect(w).toContain("katalogu");
    expect(newProductReady(setDraft(dup, { price: 100 }), catalog)).toBe(false);
    expect(newProductReady(setDraft(dup, { price: 100, dupConfirmed: true }), catalog)).toBe(true);
    // EAN już w katalogu
    const byEan = setDraft(markNew(buildImportRows([{ name: "x", ean: "5901234567890", qty: 1 }], catalog)[0]), { price: 1 });
    expect(duplicateWarning(byEan, catalog)).toContain("5901234567890");
    expect(duplicateWarning(r, catalog)).toBeNull();
  });
  it("zmiana nazwy cofa potwierdzenie duplikatu", () => {
    const dup = markNew(buildImportRows([{ name: "6PAK 80 WHEY PROTEIN 908g BANANA", qty: 2 }], catalog)[0]);
    const c = setDraft(dup, { dupConfirmed: true });
    expect(setDraft(c, { name: "inna" }).draft?.dupConfirmed).toBe(false);
  });
});

describe("partie z datą ważności", () => {
  const line = {
    name: "6PAK 80 WHEY PROTEIN 908g BANANA",
    qty: 3,
    batches: [
      { batch: "L1", expiry: "2027-05-01", qty: 2 },
      { batch: "L2", expiry: "2027-06-01", qty: 1 },
      { batch: "L3", expiry: "brak", qty: 1 },
    ],
  };
  it("dla pewnego dopasowania tworzy partie (bez niepoprawnych dat)", () => {
    const [r] = buildImportRows([line], catalog);
    expect(expiryBatchesFor(r)).toEqual([
      { expiryDate: "2027-05-01", qty: 2, note: "partia L1" },
      { expiryDate: "2027-06-01", qty: 1, note: "partia L2" },
    ]);
  });
  it("nie tworzy partii dla ask / nowego / pominiętego", () => {
    const [ask] = buildImportRows([{ ...line, name: "6PAK D3 2000 IU 90cap" }], catalog);
    expect(expiryBatchesFor(ask)).toEqual([]);
    const [r] = buildImportRows([line], catalog);
    expect(expiryBatchesFor(markSkip(r))).toEqual([]);
  });
  it("opakowanie zbiorcze: ilości partii × mnożnik", () => {
    const [r] = buildImportRows([{ ...line, unit: "Karton" }], catalog);
    expect(expiryBatchesFor(r)).toEqual([]); // jeszcze niegotowy
    expect(expiryBatchesFor(setMultiplier(r, 12))[0].qty).toBe(24);
  });
});

describe("adapter ParsedInvoice → ImportLine (FS 363)", () => {
  const dir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
  const parsed = parsedInvoiceToImport(parseInvoiceText("Sprzedawca: Nabywca:\nTrec Nutrition Sp. z o.o.\nNIP: 9581602454\n" + readFileSync(join(dir, "fs363.txt"), "utf8")));
  it("przenosi nagłówek i 25 pozycji z jednostką, VAT i ilością", () => {
    expect(parsed.invoiceNo).toContain("363");
    expect(parsed.lines).toHaveLength(25);
    expect(parsed.lines[2]).toMatchObject({ qty: 24, unit: "szt.", vatRate: 5 });
  });
  it("Karton/Zgrzewka → needsUnitConversion → wiersz ask z mnożnikiem", () => {
    const rows = buildImportRows(
      [{ name: "6PAK 80 WHEY PROTEIN 908g BANANA", qty: 1, unit: "Zgrzewka", needsUnitConversion: true }],
      catalog,
    );
    expect(rows[0].needsMultiplier).toBe(true);
  });
});
