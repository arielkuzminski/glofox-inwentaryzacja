import { describe, it, expect } from "vitest";
import { emptyReport, GlofoxSnapshot } from "../types";
import {
  ingestSnapshot,
  snapshotMetas,
  snapshotStockMap,
  sumDeltasInWindow,
  recordDelivery,
  mergeCatalog,
  recordPhysicalCount,
  physicalCountMap,
  recordCountNote,
  countNoteMap,
} from "../ledger";

function snap(capturedAt: string): GlofoxSnapshot {
  return {
    schemaVersion: 1,
    capturedAt,
    products: [
      {
        productId: "P1",
        name: "Baton",
        presentations: [
          { presentationId: "V1", name: "Czekolada", stock: 100, price: 10 },
          { presentationId: "V2", name: "Wanilia", stock: 40, price: 10 },
        ],
      },
    ],
    sales: [
      { orderId: "o1", productId: "P1", presentationId: "V1", qty: 3, soldAt: capturedAt },
    ],
  };
}

describe("ingestSnapshot", () => {
  it("tworzy SNAPSHOT per wariant + SALES_IMPORT z ujemną deltą", () => {
    let r = emptyReport();
    r = ingestSnapshot(r, snap("2026-06-01T20:00:00.000Z"));
    const snaps = r.ledger.filter((e) => e.type === "SNAPSHOT");
    const sales = r.ledger.filter((e) => e.type === "SALES_IMPORT");
    expect(snaps).toHaveLength(2);
    expect(sales).toHaveLength(1);
    expect(sales[0].qty).toBe(-3);
    expect(r.catalog).toHaveLength(1);
  });

  it("jest idempotentny — ponowny import tego samego snapshotu nie duplikuje", () => {
    let r = emptyReport();
    const s = snap("2026-06-01T20:00:00.000Z");
    r = ingestSnapshot(r, s);
    r = ingestSnapshot(r, s);
    expect(r.ledger.filter((e) => e.type === "SNAPSHOT")).toHaveLength(2);
    expect(r.ledger.filter((e) => e.type === "SALES_IMPORT")).toHaveLength(1);
  });
});

describe("snapshotMetas / snapshotStockMap", () => {
  it("zwraca źródła posortowane po czasie i poprawny stan", () => {
    let r = emptyReport();
    r = ingestSnapshot(r, snap("2026-06-10T20:00:00.000Z"));
    r = ingestSnapshot(r, snap("2026-06-01T20:00:00.000Z"));
    const metas = snapshotMetas(r.ledger);
    expect(metas.map((m) => m.source)).toEqual([
      "2026-06-01T20:00:00.000Z",
      "2026-06-10T20:00:00.000Z",
    ]);
    const stock = snapshotStockMap(r.ledger, "2026-06-01T20:00:00.000Z");
    expect(stock.get("P1::V1")).toBe(100);
    expect(stock.get("P1::V2")).toBe(40);
  });
});

describe("recordPhysicalCount / physicalCountMap", () => {
  const SRC = "2026-06-01T20:00:00.000Z";

  it("zapisuje policzoną ilość jako PHYSICAL_COUNT przypiętą do snapshotu", () => {
    let r = emptyReport();
    r = recordPhysicalCount(r, {
      productId: "P1",
      presentationId: "V1",
      count: 7,
      snapshotSource: SRC,
    });
    const ev = r.ledger.find((e) => e.type === "PHYSICAL_COUNT");
    expect(ev?.qty).toBe(7);
    expect(ev?.source).toBe(SRC);
    expect(physicalCountMap(r.ledger, SRC).get("P1::V1")).toBe(7);
  });

  it("najnowszy wpis wygrywa (korekta), ale ślad zostaje w ledgerze", () => {
    let r = emptyReport();
    r = recordPhysicalCount(r, { productId: "P1", presentationId: "V1", count: 7, snapshotSource: SRC });
    r = recordPhysicalCount(r, { productId: "P1", presentationId: "V1", count: 9, snapshotSource: SRC });
    expect(physicalCountMap(r.ledger, SRC).get("P1::V1")).toBe(9);
    expect(r.ledger.filter((e) => e.type === "PHYSICAL_COUNT")).toHaveLength(2);
  });

  it("rozdziela liczenia per snapshot (sesja)", () => {
    const OTHER = "2026-07-01T20:00:00.000Z";
    let r = emptyReport();
    r = recordPhysicalCount(r, { productId: "P1", presentationId: "V1", count: 7, snapshotSource: SRC });
    r = recordPhysicalCount(r, { productId: "P1", presentationId: "V1", count: 3, snapshotSource: OTHER });
    expect(physicalCountMap(r.ledger, SRC).get("P1::V1")).toBe(7);
    expect(physicalCountMap(r.ledger, OTHER).get("P1::V1")).toBe(3);
  });
});

describe("sumDeltasInWindow", () => {
  it("liczy tylko zdarzenia w (afterAt, untilAt]", () => {
    let r = emptyReport();
    r = recordDelivery(r, { productId: "P1", presentationId: "V1", qty: 10, at: "2026-06-02T12:00:00.000Z" });
    r = recordDelivery(r, { productId: "P1", presentationId: "V1", qty: 5, at: "2026-06-20T12:00:00.000Z" });
    const sums = sumDeltasInWindow(
      r.ledger,
      "DELIVERY",
      "2026-06-01T00:00:00.000Z",
      "2026-06-10T00:00:00.000Z",
    );
    expect(sums.get("P1::V1")).toBe(10); // druga dostawa poza oknem
  });
});

describe("recordCountNote / countNoteMap", () => {
  const SRC = "2026-06-01T20:00:00.000Z";

  it("zapisuje uwagę do pozycji spisu, przypiętą do snapshotu", () => {
    let r = ingestSnapshot(emptyReport(), snap(SRC));
    r = recordCountNote(r, {
      productId: "P1",
      presentationId: "V1",
      note: "stłuczka",
      snapshotSource: SRC,
    });

    expect(countNoteMap(r.ledger, SRC).get("P1::V1")).toBe("stłuczka");
  });

  it("najnowsza uwaga wygrywa, ślad poprzedniej zostaje w ledgerze", () => {
    let r = ingestSnapshot(emptyReport(), snap(SRC));
    const base = { productId: "P1", presentationId: "V1", snapshotSource: SRC };
    r = recordCountNote(r, { ...base, note: "stłuczka" });
    r = recordCountNote(r, { ...base, note: "zwrot do dostawcy" });

    expect(countNoteMap(r.ledger, SRC).get("P1::V1")).toBe("zwrot do dostawcy");
    expect(r.ledger.filter((e) => e.type === "COUNT_NOTE")).toHaveLength(2);
  });

  it("nie miesza uwag między sesjami spisu", () => {
    let r = ingestSnapshot(emptyReport(), snap(SRC));
    r = ingestSnapshot(r, snap("2026-06-08T20:00:00.000Z"));
    r = recordCountNote(r, {
      productId: "P1",
      presentationId: "V1",
      note: "stłuczka",
      snapshotSource: SRC,
    });

    expect(countNoteMap(r.ledger, "2026-06-08T20:00:00.000Z").size).toBe(0);
  });

  it("REGRESJA: uwaga nie zmienia matematyki stanu (nie jest deltą)", () => {
    let r = ingestSnapshot(emptyReport(), snap(SRC));
    const before = sumDeltasInWindow(r.ledger, "ADJUSTMENT", "0", "9999");
    r = recordCountNote(r, {
      productId: "P1",
      presentationId: "V1",
      note: "stłuczka",
      snapshotSource: SRC,
    });
    const after = sumDeltasInWindow(r.ledger, "ADJUSTMENT", "0", "9999");

    expect(after).toEqual(before);
    expect([...after.values()]).toEqual([]);
  });
});

describe("pola VAT produktu", () => {
  it("ingestSnapshot zachowuje vatRate/vatName/vatError, a stare snapshoty bez nich działają", () => {
    const s = snap("2026-06-01T10:00:00.000Z");
    s.products.push(
      { productId: "P2", name: "Z VAT", presentations: [], vatRate: 23, vatName: "VAT 23%" },
      { productId: "P3", name: "Błąd", presentations: [], vatRate: null, vatName: null, vatError: true },
    );
    const r = ingestSnapshot(emptyReport(), s);
    const by = Object.fromEntries(r.catalog.map((p) => [p.productId, p]));
    expect(by.P2.vatRate).toBe(23);
    expect(by.P2.vatName).toBe("VAT 23%");
    expect(by.P3.vatError).toBe(true);
    expect("vatRate" in by.P1).toBe(false);
  });

  it("świeży snapshot nadpisuje stare dane o VAT", () => {
    const a = snap("2026-06-01T10:00:00.000Z");
    a.products[0].vatRate = null;
    a.products[0].vatError = true;
    const b = snap("2026-06-08T10:00:00.000Z");
    b.products[0].vatRate = 23;
    const r = ingestSnapshot(ingestSnapshot(emptyReport(), a), b);
    expect(r.catalog[0].vatRate).toBe(23);
    expect(r.catalog[0].vatError).toBeUndefined();
  });
});

describe("mergeCatalog — dane o VAT nie giną przy świeżym snapshocie bez nich", () => {
  const prod = (extra: object = {}) => ({ productId: "P1", name: "Cola", presentations: [], ...extra });

  it("świeży produkt bez pól VAT zachowuje stare vatRate/vatName i oznacza je jako nieaktualne", () => {
    const r = mergeCatalog([prod({ vatRate: 23, vatName: "VAT 23%" })], [prod()]);
    expect(r[0]).toMatchObject({ vatRate: 23, vatName: "VAT 23%", vatStale: true });
  });

  it("świeży produkt z vatError zachowuje stare vatRate (bez vatError), z flagą vatStale", () => {
    const r = mergeCatalog(
      [prod({ vatRate: 8, vatName: "VAT 8%" })],
      [prod({ vatRate: null, vatName: null, vatError: true })],
    );
    expect(r[0].vatRate).toBe(8);
    expect(r[0].vatName).toBe("VAT 8%");
    expect(r[0].vatStale).toBe(true);
    expect(r[0].vatError).toBeUndefined();
  });

  it("znane „bez VAT” (null) też jest zachowane", () => {
    const r = mergeCatalog([prod({ vatRate: null, vatName: null })], [prod()]);
    expect(r[0].vatRate).toBeNull();
    expect(r[0].vatStale).toBe(true);
  });

  it("świeży produkt z poprawnym VAT wygrywa i nie ma vatStale", () => {
    const r = mergeCatalog([prod({ vatRate: 23, vatStale: true })], [prod({ vatRate: 5, vatName: "VAT 5%" })]);
    expect(r[0].vatRate).toBe(5);
    expect(r[0].vatStale).toBeUndefined();
  });

  it("gdy stary też nie zna VAT, świeży vatError zostaje jak jest", () => {
    const r = mergeCatalog([prod()], [prod({ vatRate: null, vatName: null, vatError: true })]);
    expect(r[0].vatError).toBe(true);
    expect(r[0].vatStale).toBeUndefined();
  });

  it("inne pola produktu pochodzą ze świeżego snapshotu (nazwa, prezentacje)", () => {
    const r = mergeCatalog([prod({ vatRate: 23 })], [prod({ name: "Cola Zero" })]);
    expect(r[0].name).toBe("Cola Zero");
    expect(r[0].vatRate).toBe(23);
  });

  it("ingestSnapshot bez pól VAT nie kasuje wcześniejszych stawek", () => {
    const a = snap("2026-06-01T10:00:00.000Z");
    a.products[0].vatRate = 23;
    a.products[0].vatName = "VAT 23%";
    const b = snap("2026-06-08T10:00:00.000Z"); // jak z bookmarkletu, gdy price-breakdown padł
    const r = ingestSnapshot(ingestSnapshot(emptyReport(), a), b);
    expect(r.catalog[0]).toMatchObject({ vatRate: 23, vatName: "VAT 23%", vatStale: true });
  });
});
