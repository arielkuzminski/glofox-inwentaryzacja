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
    const m = setMultiplier(r0, 12);
    expect(m.qtyInUnits).toBe(24);
    // mnożnik i dopasowanie to DWA osobne warunki gotowości
    expect(m.status).toBe("ask");
    expect(rowReady(m)).toBe(false);
    const r = chooseVariant(m, m.chosen!);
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
    const m = setMultiplier(r, 12);
    expect(expiryBatchesFor(m)).toEqual([]); // mnożnik nie potwierdza dopasowania
    expect(expiryBatchesFor(chooseVariant(m, m.chosen!))[0].qty).toBe(24);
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


import {
  dateBeforeSnapshotWarning,
  localDay,
  findInvoiceDuplicates,
  invoiceBatchId,
  parseDeliveryDate,
  batchesFromLedger,
  nextBatchId,
  normSupplier,
} from "../invoiceImport";
import { emptyReport } from "../types";
import { ingestSnapshot, recordAdjustment, recordDelivery } from "../ledger";

describe("#11 równe score kilku wariantów → ask", () => {
  it("produkt z dwoma wariantami o tej samej nazwie nie jest 'matched'", () => {
    const two: Product = {
      productId: "two",
      name: "PRODUKT DWUWARIANTOWY 5901111111111",
      presentations: [
        { presentationId: "a", name: "S", stock: 1, price: 1 },
        { presentationId: "b", name: "M", stock: 1, price: 1 },
      ],
    };
    const [r] = buildImportRows([{ name: "PRODUKT DWUWARIANTOWY", qty: 1 }], [two]);
    expect(r.status).toBe("ask");
    expect(r.ambiguous).toBe(true);
    expect(r.chosen).toBeUndefined(); // człowiek wybiera wariant sam (E)
    // #8: po wyborze wariantu remis znika
    const picked = chooseVariant(r, { productId: "two", presentationId: "b" });
    expect(picked.status).toBe("matched");
    expect(picked.ambiguous).toBeFalsy();
    expect(rowReady(r)).toBe(false);
    const [e] = buildImportRows([{ name: "x", ean: "5901111111111", qty: 1 }], [two]);
    expect(e.status).toBe("ask");
  });
});

describe("#12 data przyjęcia", () => {
  it("poprawna data → ISO, pusta/zła → null (bez RangeError)", () => {
    expect(parseDeliveryDate("2026-11-13")).toBe(new Date("2026-11-13T12:00:00").toISOString());
    expect(parseDeliveryDate("")).toBeNull();
    expect(parseDeliveryDate("2026-13-45")).toBeNull();
    expect(parseDeliveryDate("wczoraj")).toBeNull();
  });
});

describe("#13 ostrzeżenie o dacie sprzed ostatniego snapshotu", () => {
  const rep = ingestSnapshot(emptyReport(), {
    schemaVersion: 1,
    capturedAt: "2026-06-01T20:00:00.000Z",
    products: [{ productId: "a", name: "A", presentations: [{ presentationId: "v", name: "", stock: 1, price: 1 }] }],
    sales: [],
  });
  it("data przed capturedAt → ostrzeżenie, po → brak, brak snapshotu → brak", () => {
    expect(dateBeforeSnapshotWarning("2026-05-30", rep)).toMatch(/snapshot/i);
    expect(dateBeforeSnapshotWarning("2026-06-05", rep)).toBeNull();
    expect(dateBeforeSnapshotWarning("2026-05-30", emptyReport())).toBeNull();
    expect(dateBeforeSnapshotWarning("", rep)).toBeNull();
  });

  it("dostawa z dziś po wieczornym snapshocie — bez ostrzeżenia; z wczoraj — z ostrzeżeniem (dni lokalne)", () => {
    const evening = ingestSnapshot(emptyReport(), {
      schemaVersion: 1,
      capturedAt: new Date(2026, 11, 7, 19, 30).toISOString(),
      products: [{ productId: "a", name: "A", presentations: [{ presentationId: "v", name: "", stock: 1, price: 1 }] }],
      sales: [],
    });
    expect(dateBeforeSnapshotWarning("2026-12-07", evening)).toBeNull();
    expect(dateBeforeSnapshotWarning("2026-12-06", evening)).toMatch(/sprzed ostatniego snapshotu \(2026-12-07\)/);
  });

  it("localDay: dzień lokalny, nie UTC (00:30 to już dziś)", () => {
    expect(localDay(new Date(2026, 11, 7, 0, 30))).toBe("2026-12-07");
    expect(localDay(new Date(2026, 11, 7, 23, 59))).toBe("2026-12-07");
  });
});

describe("#9 batchId, duplikat faktury, odtworzenie z ledgera", () => {
  const items = [
    { productId: "a", presentationId: "v", qty: 3 },
    { productId: "b", presentationId: "w", qty: 2 },
  ];
  it("batchId deterministyczny: ta sama faktura i pozycje → ten sam id, niezależnie od kolejności", () => {
    const id1 = invoiceBatchId("Trec", "FS 363", items);
    expect(invoiceBatchId("Trec", "FS 363", [...items].reverse())).toBe(id1);
    expect(id1).toMatch(/^dostawa-/);
    expect(id1).toContain("FS_363");
  });
  it("inna ilość lub inna faktura → inny id", () => {
    const id1 = invoiceBatchId("Trec", "FS 363", items);
    expect(invoiceBatchId("Trec", "FS 363", [{ ...items[0], qty: 4 }, items[1]])).not.toBe(id1);
    expect(invoiceBatchId("Trec", "FS 364", items)).not.toBe(id1);
  });
  const withInvoice = recordDelivery(emptyReport(), {
    productId: "a", presentationId: "v", qty: 3, at: "2026-11-13T12:00:00.000Z",
    source: "invoice", invoiceNo: "FS 363", supplier: "Trec",
  });
  it("findInvoiceDuplicates znajduje wcześniejszy wpis tej samej faktury (ten sam dostawca lub brak dostawcy)", () => {
    expect(findInvoiceDuplicates(withInvoice.ledger, "FS 363", "Trec")).toHaveLength(1);
    expect(findInvoiceDuplicates(withInvoice.ledger, " fs 363 ", "trec")).toHaveLength(1);
    // C: zdarzenie z dostawcą NIE pasuje do pustego dostawcy (i odwrotnie); normalizacja spacji/wielkości liter
    expect(findInvoiceDuplicates(withInvoice.ledger, "FS 363", "")).toHaveLength(0);
    expect(findInvoiceDuplicates(withInvoice.ledger, "FS 363", "  TREC  ")).toHaveLength(1);
    expect(normSupplier("  Trec   Nutrition  Sp. ")).toBe("trec nutrition sp.");
    expect(findInvoiceDuplicates(withInvoice.ledger, "FS 363", "Inny")).toHaveLength(0);
    expect(findInvoiceDuplicates(withInvoice.ledger, "FS 999", "Trec")).toHaveLength(0);
    expect(findInvoiceDuplicates(withInvoice.ledger, "", "Trec")).toHaveLength(0);
  });
});

describe("batchId w ledgerze (A, B)", () => {
  const D = (over: Record<string, unknown>) => ({
    productId: "a", presentationId: "v", qty: 1, at: "2026-11-13T12:00:00.000Z",
    source: "invoice", invoiceNo: "FS 363", supplier: "Trec", batchId: "B1", ...over,
  });
  it("nextBatchId: pierwszy zapis = baza, kolejny z tą samą bazą dostaje #2, potem #3", () => {
    let rep = emptyReport();
    expect(nextBatchId(rep.ledger, "dostawa-Trec-FS_363-abc")).toBe("dostawa-Trec-FS_363-abc");
    rep = recordDelivery(rep, D({ batchId: "dostawa-Trec-FS_363-abc" }) as never);
    expect(nextBatchId(rep.ledger, "dostawa-Trec-FS_363-abc")).toBe("dostawa-Trec-FS_363-abc#2");
    rep = recordDelivery(rep, D({ batchId: "dostawa-Trec-FS_363-abc#2" }) as never);
    expect(nextBatchId(rep.ledger, "dostawa-Trec-FS_363-abc")).toBe("dostawa-Trec-FS_363-abc#3");
  });
  it("batchesFromLedger grupuje po batchId (nie po numerze faktury) i sumuje per wariant", () => {
    let rep = emptyReport();
    rep = recordDelivery(rep, D({ qty: 3 }) as never);
    rep = recordDelivery(rep, D({ qty: 2 }) as never);
    rep = recordDelivery(rep, D({ batchId: "B2", qty: 7 }) as never); // ta sama faktura, drugi zapis
    const b = batchesFromLedger(rep.ledger);
    expect(b.map((x) => x.batchId).sort()).toEqual(["B1", "B2"]);
    expect(b.find((x) => x.batchId === "B1")?.items).toEqual([{ productId: "a", presentationId: "v", qty: 5 }]);
    expect(b[0]).toMatchObject({ invoiceNo: "FS 363", supplier: "Trec" });
  });
  it("cofnięcie (ADJUSTMENT z voidsEventId i batchId) odejmuje ilość; zero znika; cała partia cofnięta = brak partii", () => {
    let rep = emptyReport();
    rep = recordDelivery(rep, D({ qty: 3 }) as never);
    rep = recordDelivery(rep, D({ productId: "b", presentationId: "w", qty: 2 }) as never);
    const ev = rep.ledger.filter((e) => e.type === "DELIVERY");
    rep = recordAdjustment(rep, {
      productId: "b", presentationId: "w", qty: -2, at: "2026-11-14T12:00:00.000Z",
      batchId: "B1", invoiceNo: "FS 363", supplier: "Trec", voidsEventId: ev[1].id,
    });
    expect(batchesFromLedger(rep.ledger)[0].items).toEqual([{ productId: "a", presentationId: "v", qty: 3 }]);
    rep = recordAdjustment(rep, {
      productId: "a", presentationId: "v", qty: -3, at: "2026-11-14T12:00:00.000Z",
      batchId: "B1", invoiceNo: "FS 363", supplier: "Trec", voidsEventId: ev[0].id,
    });
    expect(batchesFromLedger(rep.ledger)).toEqual([]);
  });
  it("ADJUSTMENT bez batchId (zwykła korekta) nie wpływa na partie", () => {
    let rep = recordDelivery(emptyReport(), D({ qty: 3 }) as never);
    rep = recordAdjustment(rep, { productId: "a", presentationId: "v", qty: -1, at: "2026-11-14T12:00:00.000Z" });
    expect(batchesFromLedger(rep.ledger)[0].items[0].qty).toBe(3);
  });
});

describe("#16 ostrzeżenia parsera i #20 niejednoznaczne liczby", () => {
  it("adapter oddziela ostrzeżenia parsera od błędów", () => {
    const inv = parseInvoiceText(
      "Sprzedawca: Nabywca:\nTrec Nutrition Sp. z o.o.\nNIP: 9581602454\n" +
        readFileSync(join(dirname(fileURLToPath(import.meta.url)), "fixtures", "fs363.txt"), "utf8"),
    );
    const parsed = parsedInvoiceToImport({ ...inv, warnings: ["suma netto się nie zgadza"] });
    expect(parsed.warnings).toEqual(["suma netto się nie zgadza"]);
    expect(parsed.errors).toEqual([]);
  });
  it("'1.000' (kropka + dokładnie 3 cyfry) jest odrzucane z komunikatem, nie zgadywane", () => {
    const r = parseImportText("5901234567890;Woda;1.000\n5901234567891;Cola;2");
    expect(r.lines).toHaveLength(1);
    expect(r.errors[0]).toContain('niejednoznaczna liczba "1.000"');
    expect(r.errors[0]).toContain("użyj 1000 lub 1,000");
  });
  it("1,000 = 1, 1.5 przechodzi (i dostaje ostrzeżenie o niecałkowitej ilości)", () => {
    const r = parseImportText("5901234567890;Woda;1,000\n5901234567891;Cola;1.5");
    expect(r.lines.map((l) => l.qty)).toEqual([1, 1.5]);
  });
  it("JSON z ilością-tekstem '1.000' też jest odrzucany", () => {
    const r = parseImportText('[{"name":"A","qty":"1.000"}]');
    expect(r.lines).toHaveLength(0);
    expect(r.errors[0]).toContain("niejednoznaczna");
  });
});

describe("unitsPerPack (faktura Coca-Cola HBC)", () => {
  const dir2 = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
  const inv = parseInvoiceText(
    "COCA-COLA HBC POLSKA SP. Z O. O.\nNIP: 524-21-06-963\n" + readFileSync(join(dir2, "cchbc-2424441187.txt"), "utf8"),
  );
  const parsed = parsedInvoiceToImport(inv);
  const water: Product[] = [
    "5000112680195 WODA KROPLA BESKIDU 0.5 NIEGAZ [k]",
    "Woda Kropla Beskidu 0.75L [k]",
    "WODA KROPLA BESKIDU 1.5 NIEGAZ 5000112679519 [k]",
    "WODA KROPLA BESKIDU 1.5 MUSUJĄCA [k]",
    "MONSTER 0.5 ULTRA WHITE 5056784906538 [k]",
  ].map((name, i) => mk("w" + i, name));

  it("adapter przenosi unitsPerPack; netUnit zostaje ceną za sztukę", () => {
    expect(parsed.lines).toHaveLength(4);
    expect(parsed.lines.map((l) => l.unitsPerPack)).toEqual([12, 12, 12, 6]);
  });
  it("qty × unitsPerPack = sztuki (72, 144, 288, 252), bez mnożnika; dopasowanie nadal do potwierdzenia", () => {
    const rows = buildImportRows(parsed.lines, water);
    expect(rows.map((r) => r.qtyInUnits)).toEqual([72, 144, 288, 252]);
    for (const r of rows) {
      expect(r.needsMultiplier).toBe(false);
      expect(r.warnings).toEqual([]);
    }
    // 0.5 / 0.75 / 1.5 rozróżniane po pojemności, a nie po przypadku
    expect(rows.map((r) => r.chosen?.productId)).toEqual(["w4", "w0", "w1", "w2"]);
    // faktura bez EAN: dopasowanie po nazwie nigdy nie jest 'high' — człowiek potwierdza
    for (const r of rows) expect(r.status).not.toBe("new");
    expect(rows.every((r) => !rowReady(r) || r.status === "matched")).toBe(true);
  });
  it("jednostka Zgrzewka z unitsPerPack nie wymaga mnożnika, bez unitsPerPack — nadal tak", () => {
    const [a] = buildImportRows([{ name: "0.5 PET X12 KROPLA BESKIDU NIEGAZOW. DRS", qty: 2, unit: "Zgrzewka", needsUnitConversion: true, unitsPerPack: 12 }], water);
    expect(a.needsMultiplier).toBe(false);
    expect(a.qtyInUnits).toBe(24);
    const [b] = buildImportRows([{ name: "0.5 PET X12 KROPLA BESKIDU NIEGAZOW. DRS", qty: 2, unit: "Zgrzewka", needsUnitConversion: true }], water);
    expect(b.needsMultiplier).toBe(true);
    expect(b.qtyInUnits).toBe(0);
  });
  it("partie ważności mnożone przez unitsPerPack", () => {
    const [r] = buildImportRows(
      [{ name: "5000112680195 WODA KROPLA BESKIDU 0.5 NIEGAZ [k]", qty: 2, unitsPerPack: 12, batches: [{ batch: "L", expiry: "2027-01-01", qty: 2 }] }],
      water,
    );
    expect(expiryBatchesFor(chooseVariant(r, r.chosen!))[0].qty).toBe(24);
  });
});

import { buildDeliveryUpdate } from "../stockUpdate";

describe("D: plik aktualizacji niesie invoiceNo i supplier", () => {
  it("buildDeliveryUpdate wypełnia invoiceNo/supplier (schemaVersion bez zmian)", () => {
    const plan = buildDeliveryUpdate([{ productId: "whey", presentationId: "v-whey", qty: 1 }], catalog, {
      batchId: "B", invoiceNo: "FS 363", supplier: "Trec",
    });
    expect(plan.file.invoiceNo).toBe("FS 363");
    expect(plan.file.supplier).toBe("Trec");
    expect(plan.file.schemaVersion).toBe(2);
    const bare = buildDeliveryUpdate([], catalog, {});
    expect("invoiceNo" in bare.file).toBe(false);
  });
});
