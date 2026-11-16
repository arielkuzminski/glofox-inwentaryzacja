// @vitest-environment jsdom
// Test logiki VAT w bookmarkletcie glofox-grab na mocku fetch (bez Glofoxa).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const SRC = readFileSync(resolve(process.cwd(), "src/bridge/glofox-grab.bookmarklet.js"), "utf8");

function fakeJwt(): string {
  const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "");
  return `${b64({ alg: "none" })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, user: { branch_id: "BR1" } })}.sig`;
}

const listview = "ABCDEFGHIJKLMNOPQRST".split("").map((id, i) => ({
  Product: {
    _id: id,
    name: `59000000000${i}0 Produkt ${id}`,
    presentations: [{ id: `V${id}`, stock: 3, retail_price: id === "D" ? 0 : 10, wholesale_price: 5 }],
  },
}));

type Handler = (url: string, init?: RequestInit) => Response | Promise<Response>;
const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });

async function run(vatHandler: (id: string, body: any) => Response | Promise<Response>) {
  let inFlight = 0;
  let maxInFlight = 0;
  const vatBodies: any[] = [];
  const handler: Handler = async (url, init) => {
    if (url.includes("/products/listview")) return json(listview);
    if (url.includes("drilldown-by-item-net-sales")) return json({ drilldown: [] });
    if (url.includes("/price-breakdown")) {
      expect(init?.method).toBe("POST");
      const h = init?.headers as Record<string, string>;
      expect(h["x-glofox-source"]).toBe("dashboard");
      expect(h["x-glofox-branch-id"]).toBe("BR1");
      const body = JSON.parse(String(init?.body));
      vatBodies.push(body);
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise((r) => setTimeout(r, 5));
      inFlight -= 1;
      return vatHandler(body.products[0].service_id, body);
    }
    return json({}, 404);
  };
  vi.stubGlobal("fetch", (u: string, i?: RequestInit) => Promise.resolve(handler(String(u), i)));
  window.fetch = globalThis.fetch;
  let captured = "";
  const OrigBlob = globalThis.Blob;
  vi.stubGlobal("Blob", class { constructor(parts: string[]) { captured = parts.join(""); } } as unknown as typeof Blob);
  void OrigBlob;
  (URL as any).createObjectURL = () => "blob:x";
  (URL as any).revokeObjectURL = () => {};
  vi.stubGlobal("prompt", () => "14");
  vi.stubGlobal("alert", vi.fn());
  HTMLAnchorElement.prototype.click = () => {};
  localStorage.setItem("tok", fakeJwt());
  // eslint-disable-next-line no-new-func
  await new Function(SRC)();
  // IIFE jest async i nie zwraca promisa — poczekaj aż Blob powstanie.
  for (let i = 0; i < 200 && !captured; i += 1) await new Promise((r) => setTimeout(r, 10));
  return { snapshot: JSON.parse(captured), vatBodies, maxInFlight };
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe("glofox-grab — VAT z price-breakdown", () => {
  it("dopisuje vatRate/vatName, pusta lista = null bez błędu, cena 0 → 1", async () => {
    const { snapshot, vatBodies } = await run((id) =>
      json({
        taxes: {
          products: [{ applied_taxes: id === "B" ? [] : [{ id: "T", name: "VAT 23%", rate: 23, price: 1.87 }] }],
        },
      }),
    );
    const by = Object.fromEntries(snapshot.products.map((p: any) => [p.productId, p]));
    expect(by.A.vatRate).toBe(23);
    expect(by.A.vatName).toBe("VAT 23%");
    expect(by.B.vatRate).toBeNull();
    expect(by.B.vatName).toBeNull();
    expect(by.B.vatError).toBeUndefined();
    const bodyD = vatBodies.find((b) => b.products[0].service_id === "D");
    expect(bodyD.products[0]).toMatchObject({ price: 1, unit_price: 1, quantity: 1, service_type: "products", discount_ids: [] });
    const bodyA = vatBodies.find((b) => b.products[0].service_id === "A");
    expect(bodyA.products[0].price).toBe(10);
  });

  it("błąd jednego zapytania daje vatError tylko temu produktowi", async () => {
    const { snapshot } = await run((id) =>
      id === "C" ? json({}, 500) : json({ taxes: { products: [{ applied_taxes: [{ name: "VAT 8%", rate: 8 }] }] } }),
    );
    const by = Object.fromEntries(snapshot.products.map((p: any) => [p.productId, p]));
    expect(by.C).toMatchObject({ vatRate: null, vatName: null, vatError: true });
    expect(by.A.vatRate).toBe(8);
    expect(by.A.vatError).toBeUndefined();
  });

  it("gdy price-breakdown pada dla wszystkich, snapshot jest jak dotąd — bez pól VAT", async () => {
    const { snapshot } = await run(() => json({}, 500));
    expect(snapshot.products).toHaveLength(20);
    for (const p of snapshot.products) {
      expect("vatRate" in p).toBe(false);
      expect("vatError" in p).toBe(false);
    }
  });

  it("nie przekracza 6 zapytań równolegle", async () => {
    const { maxInFlight } = await run(() => json({ taxes: { products: [{ applied_taxes: [] }] } }));
    expect(maxInFlight).toBeLessThanOrEqual(6);
    expect(maxInFlight).toBeGreaterThan(1);
  });
});
