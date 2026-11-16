// @vitest-environment jsdom
// Test bookmarkletu zapisującego (glofox-apply) na mocku fetch/localStorage/wyboru pliku — bez Glofoxa.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const SRC = readFileSync(resolve(process.cwd(), "src/bridge/glofox-apply.bookmarklet.js"), "utf8");

const b64 = (o: unknown) => btoa(JSON.stringify(o)).replace(/=+$/, "");
const jwt = (extra = "") =>
  `${b64({ alg: "none" })}.${b64({ exp: Math.floor(Date.now() / 1000) + 3600, user: { branch_id: "BR1" }, x: extra })}.sig`;

interface Call { method: string; url: string; body: any }
type LiveProduct = Record<string, any>;

interface World {
  live: Map<string, LiveProduct>;
  calls: Call[];
  assigned: Map<string, string[]>; // productId → tax_ids
  /** price-breakdown pokazuje VAT tylko, gdy true (symulacja błędu zapisu VAT). */
  breakdownShowsVat: boolean;
  /** raz zwróć 401 dla pierwszego żądania pasującego do wzorca. */
  fail401Once?: RegExp;
  newCounter: number;
}

function product(id: string, name: string, stock: number): LiveProduct {
  return {
    _id: id, name, description: name, created: "2026-01-01", modified: "2026-01-02",
    _expanded: true, _categories: ["x"], category: "snacks",
    presentations: [{ _id: `pres-${id}`, id: `V${id}`, name: "", stock, retail_price: 10, wholesale_price: 4, _toggle: true }],
  };
}

function newWorld(): World {
  const live = new Map<string, LiveProduct>();
  live.set("A", product("A", "5900000000011 Cola 500ml", 20));
  live.set("B", product("B", "5900000000028 Fanta 500ml", 8));
  return { live, calls: [], assigned: new Map(), breakdownShowsVat: true, newCounter: 0 };
}

const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status });
const upserts = (w: World) => w.calls.filter((c) => c.url.endsWith("/products/upsert"));

function installMocks(w: World, plan: unknown, opts: { confirm?: boolean } = {}) {
  const handler = (url: string, init?: RequestInit): Response => {
    const method = init?.method ?? "GET";
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    w.calls.push({ method, url, body });
    if (w.fail401Once && w.fail401Once.test(url)) {
      w.fail401Once = undefined;
      // „Glofox” sam wyśle świeży token — bookmarklet łapie go z patchowanego fetch.
      setTimeout(() => void window.fetch("https://app.glofox.com/ping", { headers: { Authorization: `Bearer ${jwt("fresh")}` } }), 30);
      return json({}, 401);
    }
    if (url.includes("/products/listview")) return json([...w.live.values()].map((p) => ({ Product: structuredClone(p) })));
    if (url.endsWith("/products/upsert")) {
      const p = structuredClone(body);
      if (!p._id) {
        w.newCounter += 1;
        p._id = `NEW${w.newCounter}`;
        p.created = "now";
      }
      w.live.set(p._id, p);
      return json({ Product: { _id: p._id } });
    }
    if (url.endsWith("/taxes")) return json({ taxes: [{ id: "TAX23", rate: 23 }, { id: "TAX8", rate: 8 }] });
    const m = url.match(/\/taxes\/products\/([^/]+)\/assigned-taxes$/);
    if (m) {
      w.assigned.set(m[1], body.tax_ids);
      return new Response("", { status: 200 }); // PUSTE ciało, jak w prawdziwym Glofoxie
    }
    if (url.endsWith("/price-breakdown")) {
      const id = body.products[0].service_id;
      const ids = w.assigned.get(id) ?? [];
      const applied = w.breakdownShowsVat ? ids.map((t) => ({ id: t, name: `VAT ${t === "TAX23" ? 23 : 8}%`, rate: t === "TAX23" ? 23 : 8 })) : [];
      return json({ taxes: { products: [{ applied_taxes: applied }] } });
    }
    return json({}, 404);
  };
  vi.stubGlobal("fetch", (u: string, i?: RequestInit) => Promise.resolve(handler(String(u), i)));
  window.fetch = globalThis.fetch;
  // Wybór pliku: input.click() od razu „wybiera” plan.
  HTMLInputElement.prototype.click = function () {
    if (this.type !== "file") return;
    Object.defineProperty(this, "files", { value: [{ text: async () => JSON.stringify(plan) }], configurable: true });
    queueMicrotask(() => this.dispatchEvent(new Event("change")));
  };
  const confirmFn = vi.fn(() => opts.confirm ?? true);
  vi.stubGlobal("confirm", confirmFn);
  const alertFn = vi.fn();
  vi.stubGlobal("alert", alertFn);
  localStorage.setItem("tok", jwt());
  return { confirmFn, alertFn };
}

async function until<T>(fn: () => T | null | undefined | false, ms = 8000): Promise<T> {
  const t0 = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v as T;
    if (Date.now() - t0 > ms) throw new Error("until: timeout\n" + document.body.textContent);
    await new Promise((r) => setTimeout(r, 15));
  }
}
const buttonStarting = (text: string) =>
  [...document.querySelectorAll("button")].find((b) => b.textContent?.startsWith(text)) as HTMLButtonElement | undefined;

/** Odpala bookmarklet, klika TAK i czeka na raport końcowy; zwraca jego tekst. */
async function runAndConfirm(): Promise<string> {
  // eslint-disable-next-line no-new-func
  void new Function(SRC)();
  const go = await until(() => buttonStarting("TAK, zapisz"));
  go.click();
  await until(() => document.body.textContent?.includes("Zapisano i sprawdzono") || document.body.textContent?.includes("Błąd:"));
  return document.body.textContent ?? "";
}

const stockOf = (w: World, id: string) => w.live.get(id)!.presentations[0].stock;
const v1 = (items: unknown[], extra: object = {}) => ({ kind: "glofox-stock-update", schemaVersion: 1, items, ...extra });
const v2 = (items: unknown[], extra: object = {}) => ({ kind: "glofox-stock-update", schemaVersion: 2, items, ...extra });

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = "";
});
afterEach(() => vi.unstubAllGlobals());

describe("glofox-apply — spis (schemaVersion 1, wartości absolutne)", () => {
  it("zapisuje will jako wartość absolutną i przechodzi kontrolny odczyt", async () => {
    const w = newWorld();
    installMocks(w, v1([{ productId: "A", presentationId: "VA", name: "Cola", was: 20, will: 17 }]));
    const text = await runAndConfirm();
    expect(stockOf(w, "A")).toBe(17);
    expect(upserts(w)).toHaveLength(1);
    expect(text).toContain("Zapisano i sprawdzono: 1 z 1");
  });
});

describe("glofox-apply — dostawa (schemaVersion 2, delta)", () => {
  it("liczy od stanu NA ŻYWO, nie od `was`", async () => {
    const w = newWorld(); // na żywo 20, plik myśli, że było 10
    installMocks(w, v2([{ productId: "A", presentationId: "VA", name: "Cola", was: 10, delta: 5 }]));
    const text = await runAndConfirm();
    expect(stockOf(w, "A")).toBe(25); // 20 + 5, a nie 10 + 5
    expect(text).toContain("Zapisano i sprawdzono: 1 z 1");
  });

  it("ten sam wariant dwa razy w pliku sumuje się", async () => {
    const w = newWorld();
    installMocks(w, v2([
      { productId: "A", presentationId: "VA", name: "Cola", was: 20, delta: 3 },
      { productId: "A", presentationId: "VA", name: "Cola", was: 20, delta: 4 },
    ]));
    await runAndConfirm();
    expect(stockOf(w, "A")).toBe(27); // 20 + 3 + 4
  });
});

describe("glofox-apply — znany błąd raportu", () => {
  // ZNANY BŁĄD (zgłoszony właścicielowi skryptu): stan zapisuje się poprawnie (27), ale
  // kontrolny odczyt porównuje KAŻDY wiersz z `expected` z chwili jego zapisu, więc pierwszy
  // wiersz tego samego wariantu (expected 23) wypada jako „jest 27, miało być 23”.
  // `it.fails` przejdzie na zielono dopiero po naprawie — wtedy zamień na zwykłe `it`.
  it.fails("duplikat wariantu w pliku nie powinien dawać fałszywego błędu w raporcie", async () => {
    const w = newWorld();
    installMocks(w, v2([
      { productId: "A", presentationId: "VA", name: "Cola", was: 20, delta: 3 },
      { productId: "A", presentationId: "VA", name: "Cola", was: 20, delta: 4 },
    ]));
    const text = await runAndConfirm();
    expect(text).toContain("Zapisano i sprawdzono: 2 z 2");
  });
});

describe("glofox-apply — ochrona batchId", () => {
  it("druga próba tej samej partii: confirm, OK = przerwij, brak zapisów", async () => {
    const w = newWorld();
    localStorage.setItem("glofox-apply-batches", JSON.stringify(["BATCH-1"]));
    const { confirmFn } = installMocks(w, v2([{ productId: "A", presentationId: "VA", name: "Cola", was: 20, delta: 5 }], { batchId: "BATCH-1" }), { confirm: true });
    // eslint-disable-next-line no-new-func
    void new Function(SRC)();
    await until(() => confirmFn.mock.calls.length > 0);
    await new Promise((r) => setTimeout(r, 150));
    expect(confirmFn.mock.calls[0][0]).toContain("BATCH-1");
    expect(w.calls).toHaveLength(0); // nawet odczytu listview
    expect(buttonStarting("TAK, zapisz")).toBeUndefined();
    expect(stockOf(w, "A")).toBe(20);
  });

  it("Anuluj w confirm = zapisz mimo to; po zapisie partia jest zapamiętana", async () => {
    const w = newWorld();
    installMocks(w, v2([{ productId: "A", presentationId: "VA", name: "Cola", was: 20, delta: 5 }], { batchId: "BATCH-2" }), { confirm: false });
    await runAndConfirm();
    expect(stockOf(w, "A")).toBe(25);
    expect(JSON.parse(localStorage.getItem("glofox-apply-batches")!)).toContain("BATCH-2");
  });
});

describe("glofox-apply — nowe produkty (upsert + assigned-taxes + price-breakdown)", () => {
  const np = { name: "5900000000099 Nowy Baton 50g", ean: "5900000000099", price: 9.99, stock: 12, vatRate: 23, neighborProductId: "A" };

  it("zakłada produkt z kopii sąsiada, przypisuje VAT (puste 200) i kontroluje price-breakdown", async () => {
    const w = newWorld();
    installMocks(w, v2([], { newProducts: [np] }));
    const text = await runAndConfirm();

    const up = upserts(w);
    expect(up).toHaveLength(1);
    const sent = up[0].body;
    for (const k of ["_id", "created", "modified", "_expanded", "_categories"]) expect(k in sent).toBe(false);
    expect(sent.name).toBe(np.name);
    expect(sent.category).toBe("snacks"); // reszta pól sąsiada zachowana
    expect(sent.presentations).toHaveLength(1);
    expect(sent.presentations[0]).toMatchObject({ stock: 12, retail_price: 9.99, wholesale_price: 0 });
    expect("_id" in sent.presentations[0]).toBe(false);

    const idx = (re: RegExp) => w.calls.findIndex((c) => re.test(c.url));
    const iUpsert = idx(/\/products\/upsert$/);
    const iAssign = idx(/\/taxes\/products\/NEW1\/assigned-taxes$/);
    const iBreak = idx(/\/price-breakdown$/);
    expect(iAssign).toBeGreaterThan(iUpsert);
    expect(iBreak).toBeGreaterThan(iAssign);
    expect(w.calls[iAssign].body).toEqual({ tax_ids: ["TAX23"] });
    expect(w.calls[iBreak].body.products[0].service_id).toBe("NEW1");
    expect(text).toContain("nowych założonych z VAT: 1 z 1");
  });

  it("duplikat EAN w Glofoxie: nie zakłada drugi raz", async () => {
    const w = newWorld();
    w.live.set("D", product("D", "Baton stary 5900000000099", 3)); // ten sam EAN, inna nazwa
    installMocks(w, v2([], { newProducts: [np] }));
    const text = await runAndConfirm();
    expect(upserts(w)).toHaveLength(0);
    expect(text).toContain("już istnieje");
    expect(text).toContain("nowych założonych z VAT: 0 z 1");
  });

  it("błąd, gdy price-breakdown nie pokazuje VAT po zapisie", async () => {
    const w = newWorld();
    w.breakdownShowsVat = false;
    installMocks(w, v2([], { newProducts: [np] }));
    const text = await runAndConfirm();
    expect(text).toContain("NIE zapisał się");
    expect(text).toContain("nowych założonych z VAT: 0 z 1");
  });

  it("brak stawki VAT w Glofoxie to błąd bez zakładania produktu", async () => {
    const w = newWorld();
    installMocks(w, v2([], { newProducts: [{ ...np, vatRate: 5 }] }));
    const text = await runAndConfirm();
    expect(upserts(w)).toHaveLength(0);
    expect(text).toContain("brak stawki VAT 5%");
  });
});

describe("glofox-apply — 401 i ponowienie", () => {
  it("pierwszy upsert dostaje 401, bookmarklet łapie świeży token i ponawia zapis", async () => {
    const w = newWorld();
    installMocks(w, v1([{ productId: "A", presentationId: "VA", name: "Cola", was: 20, will: 15 }]));
    // eslint-disable-next-line no-new-func
    void new Function(SRC)();
    const go = await until(() => buttonStarting("TAK, zapisz"));
    w.fail401Once = /\/products\/upsert$/;
    go.click();
    await until(() => document.body.textContent?.includes("Zapisano i sprawdzono"), 10000);
    expect(upserts(w)).toHaveLength(2); // 401 + ponowienie
    expect(stockOf(w, "A")).toBe(15);
    expect(document.body.textContent).toContain("Zapisano i sprawdzono: 1 z 1");
  }, 15000);
});
