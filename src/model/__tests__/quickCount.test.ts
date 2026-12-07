import { describe, it, expect } from "vitest";
import { emptyReport, GlofoxSnapshot, ReportState } from "../types";
import { ingestSnapshot, physicalCountMap } from "../ledger";
import { mergeReports } from "../merge";
import { normalizeReport } from "../../storage/file";
import {
  addCount,
  addUnmatched,
  displayName,
  findByCode,
  latestSnapshotSource,
  quickProgress,
  unmatchedTotals,
} from "../quickCount";

const SRC = "2026-12-07T18:27:18.072Z";

function snap(): GlofoxSnapshot {
  return {
    schemaVersion: 1,
    capturedAt: SRC,
    products: [
      { productId: "A", name: "5901783950764 OSHEE SPORTS DRINK ZERO GRAPEFRUIT 750 ml [k]", presentations: [{ presentationId: "1", name: "", stock: 2, price: 6 }] },
      { productId: "B", name: "OSHEE ISOTONIC MULTIFRUIT 750 ml 5901783950283 [k]", presentations: [{ presentationId: "1", name: "", stock: 1, price: 6 }] },
      { productId: "C", name: "OSHEE ISOTONIC DRINK ORANGE 750 ML 5908260250126", presentations: [{ presentationId: "1", name: "", stock: 27, price: 6 }] },
      { productId: "D", name: "036000291452 Baton USA", presentations: [{ presentationId: "1", name: "", stock: 5, price: 9 }] },
      { productId: "E", name: "Shaker 6PAK czarny", presentations: [{ presentationId: "1", name: "", stock: 3, price: 15 }] },
    ],
    sales: [],
  };
}

const base = (): ReportState => ingestSnapshot(emptyReport(), snap());

describe("findByCode — skan EAN", () => {
  it("znajduje EAN na początku, na końcu i przed „[k]”", () => {
    const r = base();
    expect(findByCode(r, SRC, "5901783950764").map((v) => v.productId)).toEqual(["A"]);
    expect(findByCode(r, SRC, "5901783950283").map((v) => v.productId)).toEqual(["B"]);
    expect(findByCode(r, SRC, "5908260250126").map((v) => v.productId)).toEqual(["C"]);
  });

  it("zwraca stan Glofox ze snapshotu", () => {
    expect(findByCode(base(), SRC, "5908260250126")[0].systemStock).toBe(27);
  });

  it("UPC-A z aparatu pasuje do EAN-13 z wiodącym zerem (i odwrotnie)", () => {
    expect(findByCode(base(), SRC, "0036000291452").map((v) => v.productId)).toEqual(["D"]);
  });

  it("nie dopasowuje fragmentu kodu", () => {
    expect(findByCode(base(), SRC, "59017839507")).toEqual([]);
  });

  it("wpisana nazwa szuka po słowach", () => {
    expect(findByCode(base(), SRC, "shaker czarny").map((v) => v.productId)).toEqual(["E"]);
    expect(findByCode(base(), SRC, "oshee isotonic").length).toBe(2);
  });

  it("pomija produkty spoza snapshotu sesji", () => {
    const r = base();
    const withOld = { ...r, catalog: [...r.catalog, { productId: "Z", name: "5900000000001 Stary", presentations: [{ presentationId: "1", name: "", stock: 0, price: 1 }] }] };
    expect(findByCode(withOld, SRC, "5900000000001")).toEqual([]);
  });
});

describe("addCount — półka + magazynek się sumują", () => {
  it("drugie doliczenie dodaje się do pierwszego", () => {
    let r = base();
    r = addCount(r, { productId: "A", presentationId: "1", add: 4, snapshotSource: SRC });
    r = addCount(r, { productId: "A", presentationId: "1", add: 6, snapshotSource: SRC });
    expect(physicalCountMap(r.ledger, SRC).get("A::1")).toBe(10);
  });

  it("zero to też spis (pusty slot)", () => {
    const r = addCount(base(), { productId: "B", presentationId: "1", add: 0, snapshotSource: SRC });
    expect(physicalCountMap(r.ledger, SRC).get("B::1")).toBe(0);
    expect(quickProgress(r, SRC)).toEqual({ counted: 1, total: 5 });
  });
});

describe("nieznane kody", () => {
  it("sumują się per kod, korekta ujemna zeruje i znika z listy", () => {
    let r = base();
    r = addUnmatched(r, { code: "5901783951563", qty: 3, snapshotSource: SRC });
    r = addUnmatched(r, { code: "5901783951563", qty: 2, snapshotSource: SRC });
    r = addUnmatched(r, { code: "5900000000099", qty: 1, snapshotSource: SRC });
    r = addUnmatched(r, { code: "5900000000099", qty: -1, snapshotSource: SRC });
    expect(unmatchedTotals(r, SRC)).toEqual([{ code: "5901783951563", qty: 5 }]);
  });

  it("przechodzą scalanie telefon → komputer bez duplikatów", () => {
    const desktop = base();
    const phone = addUnmatched(base(), { code: "5901783951563", qty: 3, snapshotSource: SRC });
    const once = mergeReports(desktop, phone).report;
    const twice = mergeReports(once, phone).report;
    expect(unmatchedTotals(twice, SRC)).toEqual([{ code: "5901783951563", qty: 3 }]);
  });

  it("stary plik bez pola dostaje pustą listę", () => {
    const { unmatchedCounts: _drop, ...old } = base();
    expect(normalizeReport(old).unmatchedCounts).toEqual([]);
  });
});

describe("pomocnicze", () => {
  it("sesja = najnowszy snapshot", () => {
    expect(latestSnapshotSource(emptyReport())).toBeNull();
    expect(latestSnapshotSource(base())).toBe(SRC);
  });

  it("nazwa na telefon bez EAN", () => {
    expect(displayName("OSHEE ISOTONIC MULTIFRUIT 750 ml 5901783950283 [k]")).toBe("OSHEE ISOTONIC MULTIFRUIT 750 ml [k]");
  });
});
