import { describe, it, expect } from "vitest";
import { buildDeliveryUpdate, STOCK_UPDATE_KIND } from "../stockUpdate";
import type { Product } from "../types";

const catalog: Product[] = [
  {
    productId: "A",
    name: "6PAK BOOM SHOT 80ml CHERRY-RASPBERRY [k]",
    presentations: [{ presentationId: "1", name: "", stock: 16, price: 10 }],
  },
  {
    productId: "B",
    name: "PROTEIN BAR NOUGAT CARMEL 46G",
    presentations: [{ presentationId: "2", name: "", stock: 0, price: 7 }],
  },
];

describe("buildDeliveryUpdate", () => {
  it("liczy było + dostawa = będzie i zapisuje przyrost (delta)", () => {
    const plan = buildDeliveryUpdate(
      [{ productId: "A", presentationId: "1", qty: 24 }],
      catalog,
      { batchId: "b1", now: "2026-11-16T20:00:00Z" },
    );
    expect(plan.file.kind).toBe(STOCK_UPDATE_KIND);
    expect(plan.file.schemaVersion).toBe(2);
    expect(plan.file.batchId).toBe("b1");
    expect(plan.file.items).toEqual([
      {
        productId: "A",
        presentationId: "1",
        name: "6PAK BOOM SHOT 80ml CHERRY-RASPBERRY [k]",
        was: 16,
        will: 40,
        delta: 24,
      },
    ]);
    expect(plan.changed).toHaveLength(1);
  });

  it("sumuje kilka dostaw tego samego wariantu w jedną pozycję", () => {
    const plan = buildDeliveryUpdate(
      [
        { productId: "A", presentationId: "1", qty: 24 },
        { productId: "A", presentationId: "1", qty: 48 },
      ],
      catalog,
      { batchId: "b" },
    );
    expect(plan.file.items).toHaveLength(1);
    expect(plan.file.items[0].delta).toBe(72);
    expect(plan.file.items[0].will).toBe(88);
  });

  it("pomija ilości niecałkowite, zerowe i ujemne oraz nieznane produkty", () => {
    const plan = buildDeliveryUpdate(
      [
        { productId: "A", presentationId: "1", qty: 1.5 },
        { productId: "A", presentationId: "1", qty: 0 },
        { productId: "B", presentationId: "2", qty: -3 },
        { productId: "ZZZ", presentationId: "9", qty: 5 },
      ],
      catalog,
      { batchId: "b" },
    );
    expect(plan.file.items).toEqual([]);
    expect(plan.skipped).toHaveLength(4);
    expect(plan.skipped.map((s) => s.reason).join("|")).toMatch(/całkowit/);
    expect(plan.skipped.map((s) => s.reason).join("|")).toMatch(/nie ma w katalogu/);
  });

  it("generuje batchId, gdy go nie podano (ochrona przed podwójnym zapisem)", () => {
    const plan = buildDeliveryUpdate(
      [{ productId: "B", presentationId: "2", qty: 24 }],
      catalog,
    );
    expect(plan.file.batchId).toMatch(/^dostawa-/);
  });
});
