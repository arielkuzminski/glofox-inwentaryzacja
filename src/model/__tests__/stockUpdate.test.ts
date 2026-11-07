import { describe, it, expect } from "vitest";
import { buildStockUpdate, STOCK_UPDATE_KIND } from "../stockUpdate";
import type { Audit, AuditLine } from "../types";

function line(over: Partial<AuditLine>): AuditLine {
  return {
    productId: "P",
    presentationId: "V",
    productName: "Produkt",
    presentationName: "",
    unitPrice: 5,
    systemStock: 0,
    soldInWindow: null,
    physicalCount: null,
    manko: null,
    mankoValue: null,
    expectedFromBook: null,
    bookDiscrepancy: null,
    note: null,
    flagged: false,
    ...over,
  };
}
const audit = (lines: AuditLine[]): Audit => ({
  id: "a",
  openedAt: "2026-11-07T10:00:00Z",
  snapshotSource: "2026-11-07T16:56:06.882Z",
  toleranceUnits: 0,
  lines,
});

describe("buildStockUpdate", () => {
  it("bierze tylko policzone pozycje i liczy było/będzie", () => {
    const plan = buildStockUpdate(
      audit([
        line({ productId: "A", productName: "A", systemStock: 9, physicalCount: 6 }),
        line({ productId: "B", productName: "B", systemStock: 4, physicalCount: null }),
      ]),
    );
    expect(plan.file.kind).toBe(STOCK_UPDATE_KIND);
    expect(plan.file.items).toEqual([
      { productId: "A", presentationId: "V", name: "A", was: 9, will: 6 },
    ]);
    expect(plan.changed).toHaveLength(1);
    expect(plan.unchanged).toBe(0);
  });

  it("pozycja zgodna ze stanem Glofox jest w pliku, ale nie w zmianach", () => {
    const plan = buildStockUpdate(
      audit([line({ systemStock: 11, physicalCount: 11 })]),
    );
    expect(plan.file.items).toHaveLength(1);
    expect(plan.changed).toHaveLength(0);
    expect(plan.unchanged).toBe(1);
  });

  it("spis 0 jest poprawny (zerujemy stan)", () => {
    const plan = buildStockUpdate(audit([line({ systemStock: 3, physicalCount: 0 })]));
    expect(plan.changed[0].will).toBe(0);
  });

  it("odrzuca ujemne i ułamkowe spisy do skipped", () => {
    const plan = buildStockUpdate(
      audit([
        line({ productName: "Ujemny", physicalCount: -1 }),
        line({ productName: "Ulamek", physicalCount: 2.5 }),
      ]),
    );
    expect(plan.file.items).toHaveLength(0);
    expect(plan.skipped.map((s) => s.name)).toEqual(["Ujemny", "Ulamek"]);
  });

  it("zapisuje źródło snapshotu i branchId", () => {
    const plan = buildStockUpdate(audit([]), { branchId: "B1", now: "2026-11-08T00:00:00Z" });
    expect(plan.file.snapshotSource).toBe("2026-11-07T16:56:06.882Z");
    expect(plan.file.branchId).toBe("B1");
    expect(plan.file.createdAt).toBe("2026-11-08T00:00:00Z");
  });
});
