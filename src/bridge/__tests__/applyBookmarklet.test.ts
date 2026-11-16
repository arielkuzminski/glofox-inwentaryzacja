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
  // --- haki/awarie do testów rundy 11 ---
  listviewCalls: number;
  /** wywołaj fn po zaserwowaniu n-tego listview (między odczytem listy a upsertem). */
  afterListview?: { n: number; fn: () => void };
  /** wołane w momencie upsertu (przed zapisem do mocka). */
  onUpsert?: (body: any) => void;
  /** po pierwszym upsertcie wszystkie kolejne listview zwracają 500. */
  breakListviewAfterUpsert?: boolean;
  listviewBroken?: boolean;
  failUpsertFor?: Set<string>;
  failTaxes?: boolean;
  failAssigned?: boolean;
  taxes?: Array<{ id: string; rate: number; name?: string }>;
  /** liczba upsertów (do asercji o niepowtarzaniu zapisu). */
  upsertCount: number;
}

function product(id: string, name: string, stock: number, categories: string[] = ["cat-snacks"]): LiveProduct {
  return {
    _id: id, name, description: name, created: "2026-01-01", modified: "2026-01-02",
    _expanded: true, _categories: categories.map((c) => ({ _id: c, name: c })), categories,
    presentations: [{ _id: `pres-${id}`, id: `V${id}`, name: "", stock, retail_price: 10, wholesale_price: 4, _toggle: true, barcode: `BC-${id}`, sku: `SKU-${id}` }],
  };
}

function newWorld(): World {
  const live = new Map<string, LiveProduct>();
  live.set("A", product("A", "5900000000011 Cola 500ml", 20));
  live.set("B", product("B", "5900000000028 Fanta 500ml", 8));
  return { live, calls: [], assigned: new Map(), breakdownShowsVat: true, newCounter: 0, listviewCalls: 0, upsertCount: 0 };
}

const origInputClick = HTMLInputElement.prototype.click;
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
    if (url.includes("/products/listview")) {
      w.listviewCalls += 1;
      if (w.listviewBroken) return json({}, 500);
      const out = json([...w.live.values()].map((p) => ({ Product: structuredClone(p) })));
      if (w.afterListview && w.afterListview.n === w.listviewCalls) w.afterListview.fn();
      return out;
    }
    const mv = url.match(/\/products\/view\/([^/?]+)$/);
    if (mv) {
      const p = w.live.get(mv[1]);
      return p ? json([{ Product: structuredClone(p) }]) : json({}, 404);
    }
    if (url.endsWith("/products/upsert")) {
      w.upsertCount += 1;
      w.onUpsert?.(body);
      if (body._id && w.failUpsertFor?.has(body._id)) return json({}, 500);
      if (w.breakListviewAfterUpsert) w.listviewBroken = true;
      const p = structuredClone(body);
      if (!p._id) {
        w.newCounter += 1;
        p._id = `NEW${w.newCounter}`;
        p.created = "now";
      }
      w.live.set(p._id, p);
      return json({ Product: { _id: p._id } });
    }
    if (url.endsWith("/taxes")) {
      if (w.failTaxes) return json({}, 500);
      return json({ taxes: w.taxes ?? [{ id: "TAX23", rate: 23 }, { id: "TAX8", rate: 8 }] });
    }
    const m = url.match(/\/taxes\/products\/([^/]+)\/assigned-taxes$/);
    if (m) {
      if (w.failAssigned) return json({}, 500);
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
    if (this.type !== "file") return origInputClick.call(this); // checkboxy działają normalnie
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
  it("duplikat wariantu w pliku nie powinien dawać fałszywego błędu w raporcie", async () => {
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
    expect(sent.categories).toEqual(["cat-snacks"]); // reszta pól sąsiada zachowana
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


// ───────────────────────── runda 11: poprawki z przeglądu ─────────────────────────

const ls = (k: string): string[] => JSON.parse(localStorage.getItem(k) || "[]");
const closeModal = () => { document.body.innerHTML = ""; };
const delta = (id: string, name: string, d: number) => ({ productId: id, presentationId: `V${id}`, name, was: 0, delta: d });
const newText = () => document.body.textContent ?? "";

/** Odpala i czeka aż pojawi się modal (bez klikania TAK). */
async function open(): Promise<void> {
  // eslint-disable-next-line no-new-func
  void new Function(SRC)();
  await until(() => document.querySelector("button"));
}
async function clickGo(label = "TAK, zapisz"): Promise<string> {
  const go = await until(() => buttonStarting(label));
  go.click();
  await until(() => /Zapisano|Błąd:/.test(newText()));
  return newText();
}

describe("#1 partia „w toku” i odporność na błędy po zapisie delt", () => {
  it("partia jest zapamiętana jako „w toku” ZANIM poleci pierwszy upsert, a po sukcesie jako zakończona", async () => {
    const w = newWorld();
    let wipAtUpsert: string[] = [];
    w.onUpsert = () => { wipAtUpsert = ls("glofox-apply-wip"); };
    installMocks(w, v2([delta("A", "Cola", 5)], { batchId: "B-WIP" }));
    await runAndConfirm();
    expect(wipAtUpsert).toContain("B-WIP");
    expect(ls("glofox-apply-wip")).not.toContain("B-WIP");
    expect(ls("glofox-apply-batches")).toContain("B-WIP");
  });

  it("błąd w fazie nowych produktów (taxes 500) nie gubi informacji o zapisanych deltach, a retry nie dubluje stanu", async () => {
    const w = newWorld();
    w.failTaxes = true;
    const np = { name: "5900000000099 Nowy Baton 50g", ean: "5900000000099", price: 9.99, stock: 12, vatRate: 23, neighborProductId: "A" };
    const plan = v2([delta("A", "Cola", 5)], { batchId: "B-NP", newProducts: [np] });
    installMocks(w, plan);
    const text = await runAndConfirm();
    expect(stockOf(w, "A")).toBe(25);
    expect(text).toMatch(/Zapisano[^.]*1 z 1/); // delty: raport pokazuje, co poszło
    expect(text).toContain("Nowe produkty: nie wykonano");
    expect(text).toContain("HTTP 500");
    expect(ls("glofox-apply-wip")).toContain("B-NP"); // niepełny sukces → nadal „w toku”

    // retry po naprawie: delta NIE jest dodana drugi raz, nowy produkt powstaje raz
    w.failTaxes = false;
    closeModal();
    installMocks(w, plan);
    await runAndConfirm();
    expect(stockOf(w, "A")).toBe(25);
    expect([...w.live.keys()].filter((k) => k.startsWith("NEW"))).toHaveLength(1);
  });

  it("błąd kontrolnego odczytu: raport pokazuje, co zapisano, partia nie ginie, retry nie dubluje", async () => {
    const w = newWorld();
    w.breakListviewAfterUpsert = true; // po upsercie listview pada → kontrolny odczyt się nie uda
    const plan = v2([delta("A", "Cola", 5)], { batchId: "B-CTRL" });
    installMocks(w, plan);
    await open();
    const text = await clickGo();
    expect(stockOf(w, "A")).toBe(25);
    expect(text).toContain("Kontrolny odczyt nie powiódł się");
    expect(text).toMatch(/Zapisano[^.]*1 z 1/);
    expect(ls("glofox-apply-wip")).toContain("B-CTRL");

    w.listviewBroken = false;
    w.breakListviewAfterUpsert = false;
    closeModal();
    installMocks(w, plan);
    await open();
    expect(newText()).toContain("już zapisane wcześniej");
    expect(stockOf(w, "A")).toBe(25);
  });
});

describe("#2 idempotencja na poziomie wiersza", () => {
  const plan = () => v2([delta("A", "Cola", 5), delta("B", "Fanta", 3)], { batchId: "B-PART" });

  it("po częściowym zapisie ponowne wczytanie pliku pomija zapisane wiersze i dopisuje tylko brakujące (bez confirm)", async () => {
    const w = newWorld();
    w.failUpsertFor = new Set(["B"]);
    installMocks(w, plan());
    await runAndConfirm();
    expect(stockOf(w, "A")).toBe(25);
    expect(stockOf(w, "B")).toBe(8);
    expect(ls("glofox-apply-rows")).toContain("B-PART::A::VA");
    expect(ls("glofox-apply-rows")).not.toContain("B-PART::B::VB");

    w.failUpsertFor = undefined;
    closeModal();
    const { confirmFn } = installMocks(w, plan());
    await open();
    expect(newText()).toContain("już zapisane wcześniej");
    expect(newText()).toContain("Cola");
    await clickGo("TAK, zapisz (1");
    await until(() => /Zapisano i sprawdzono/.test(newText()));
    expect(confirmFn).not.toHaveBeenCalled();
    expect(stockOf(w, "A")).toBe(25); // nie ruszone drugi raz
    expect(stockOf(w, "B")).toBe(11);
    expect(ls("glofox-apply-batches")).toContain("B-PART");
  });

  it("„Zapisz mimo to całość” świadomie dopisuje także już zapisane wiersze", async () => {
    const w = newWorld();
    localStorage.setItem("glofox-apply-rows", JSON.stringify(["B-PART::A::VA"]));
    installMocks(w, plan());
    await open();
    const all = await until(() => buttonStarting("Zapisz mimo to całość"));
    all.click();
    await until(() => buttonStarting("TAK, zapisz (2"));
    await clickGo("TAK, zapisz (2");
    expect(stockOf(w, "A")).toBe(25);
    expect(stockOf(w, "B")).toBe(11);
  });

  it("ten sam wariant dwa razy w pliku: zapisane wiersze liczone osobno (retry dopisuje tylko brakujący)", async () => {
    const w = newWorld();
    const p2 = v2([delta("A", "Cola", 3), delta("A", "Cola", 4)], { batchId: "B-DUP" });
    let n = 0;
    w.onUpsert = () => { n += 1; };
    w.failUpsertFor = new Set();
    installMocks(w, p2);
    // pierwszy zapis przechodzi, drugi pada (A pada dopiero od drugiego upsertu)
    const orig = w.onUpsert;
    w.onUpsert = (b) => { orig(b); if (n === 2) w.failUpsertFor!.add("A"); };
    await runAndConfirm();
    expect(stockOf(w, "A")).toBe(23);
    w.failUpsertFor = new Set();
    w.onUpsert = undefined;
    closeModal();
    installMocks(w, p2);
    await open();
    await clickGo("TAK, zapisz (1");
    expect(stockOf(w, "A")).toBe(27); // 23 + 4, a nie 23 + 3 + 4
  });
});

describe("#3 świeży odczyt produktu tuż przed upsertem (tryb delta)", () => {
  it("sprzedaż zrobiona między odczytem listy a upsertem nie ginie", async () => {
    const w = newWorld(); // A = 20
    // lista czytana jest 2 razy (start + odczyt przed zapisem); po 2. „sprzedaż” zmniejsza stan do 18
    w.afterListview = { n: 2, fn: () => { w.live.get("A")!.presentations[0].stock = 18; } };
    installMocks(w, v2([delta("A", "Cola", 5)]));
    const text = await runAndConfirm();
    expect(stockOf(w, "A")).toBe(23); // 18 + 5, a nie 20 + 5
    expect(text).toContain("Zapisano i sprawdzono: 1 z 1");
  });
});

describe("#4 duplikaty nowych produktów", () => {
  const base = { price: 9.99, stock: 12, vatRate: 23, neighborProductId: "A" };

  it("normalizacja w bookmarkletcie jest zgodna z src/model/match.ts (kopia pilnowana testem)", async () => {
    const m = SRC.match(/\/\/ <<NORM-COPY([\s\S]*?)\/\/ NORM-COPY>>/);
    expect(m, "brak bloku NORM-COPY w bookmarkletcie").toBeTruthy();
    // eslint-disable-next-line no-new-func
    const copy = new Function(m![1] + "; return { normalizeForMatch, parseName };")();
    const { normalizeForMatch } = await import("../../model/match");
    const names = [
      "5902114081959 6PAK CRAZE SHOT 80ml LEMON-GRAPE [k]", "6PAK CRAZE SHOT LEMON-GRAPE 80 ML 5902811804080",
      "Żółta  Gruszka 500ml", "5900617013064 Sante Go On Protein Crisp Bar 50g Caramel-Nut",
      "ALLNUTRITION CREATINE MUSCLE MAX 500 g ORANGE", "6PAK D3 2000 IU 90cap 2106", "Woda (k) 0,5L", "6PAK CITRULLINE 450g JAR LEMON",
      "F**KING DELICIOUS PROTEIN CHIPS 60G", "Karta Członkowska", "Kłódka 5900000000011",
    ];
    for (const n of names) expect(copy.normalizeForMatch(n), n).toBe(normalizeForMatch(n));
  });

  it("EAN to osobny token: EAN-8 będący podciągiem innego numeru nie jest duplikatem", async () => {
    const w = newWorld();
    w.live.set("D", product("D", "Zestaw 123456789012 duży", 3)); // zawiera ciąg 12345678
    installMocks(w, v2([], { newProducts: [{ ...base, name: "12345678 Nowy Baton", ean: "12345678" }] }));
    await runAndConfirm();
    expect(upserts(w)).toHaveLength(1);
  });

  it("duplikat WEWNĄTRZ pliku: drugi wiersz z tym samym EAN nie zakłada się drugi raz", async () => {
    const w = newWorld();
    installMocks(w, v2([], { newProducts: [
      { ...base, name: "5900000000099 Nowy Baton 50g", ean: "5900000000099" },
      { ...base, name: "Nowy Baton 50g 5900000000099", ean: "5900000000099" },
    ] }));
    const text = await runAndConfirm();
    expect(upserts(w)).toHaveLength(1);
    expect(text).toContain("już istnieje");
  });

  it("para „X” i „X [k]” to NIE duplikat (w obie strony)", async () => {
    const w = newWorld();
    w.live.set("K", product("K", "Woda Kropla 0.5L [k]", 3));
    w.live.set("N", product("N", "Sok Jabłkowy 1L", 3));
    installMocks(w, v2([], { newProducts: [
      { ...base, name: "Woda Kropla 0.5L" },
      { ...base, name: "Sok Jabłkowy 1L [k]" },
    ] }));
    await runAndConfirm();
    expect(upserts(w)).toHaveLength(2);
  });

  it("ta sama nazwa w innej kolejności słów i z diakrytykami = duplikat; inna gramatura = nie", async () => {
    const w = newWorld();
    w.live.set("G", product("G", "5900000000011 GRUSZKA ŻÓŁTA 500 ml", 3));
    installMocks(w, v2([], { newProducts: [
      { ...base, name: "Żółta gruszka 500ml" },
      { ...base, name: "Żółta gruszka 750ml" },
    ] }));
    const text = await runAndConfirm();
    expect(upserts(w)).toHaveLength(1);
    expect(upserts(w)[0].body.name).toBe("Żółta gruszka 750ml");
    expect(text).toContain("już istnieje");
  });
});

describe("#5 produkt wzorcowy (neighbor)", () => {
  const base = { price: 9.99, stock: 12, vatRate: 23 };

  it("bez neighborProductId i bez produktu z tą samą marką: nie zakłada, prosi o neighborProductId", async () => {
    const w = newWorld();
    installMocks(w, v2([], { newProducts: [{ ...base, name: "ZUPEŁNIE NOWA marka 500ml" }] }));
    const text = await runAndConfirm();
    expect(upserts(w)).toHaveLength(0);
    expect(text).toContain("brak produktu wzorcowego — wskaż neighborProductId");
  });

  it("marka = całe pierwsze słowo, nie podciąg („Col” nie pasuje do „Cola”)", async () => {
    const w = newWorld();
    installMocks(w, v2([], { newProducts: [{ ...base, name: "5900000000099 Col Zero 500ml" }] }));
    const text = await runAndConfirm();
    expect(upserts(w)).toHaveLength(0);
    expect(text).toContain("brak produktu wzorcowego");
  });

  it("wybiera sąsiada z tą samą marką; gdy kategorie sąsiadów się różnią — nie zakłada", async () => {
    const w = newWorld();
    installMocks(w, v2([], { newProducts: [{ ...base, name: "5900000000099 Cola Zero 500ml" }] }));
    await runAndConfirm();
    expect(upserts(w)).toHaveLength(1);
    expect(upserts(w)[0].body.categories).toEqual(["cat-snacks"]);

    const w2 = newWorld();
    w2.live.set("C2", product("C2", "5900000000100 Cola Light 330ml", 3, ["cat-drinks"]));
    closeModal();
    installMocks(w2, v2([], { newProducts: [{ ...base, name: "5900000000099 Cola Zero 500ml" }] }));
    const text = await runAndConfirm();
    expect(upserts(w2)).toHaveLength(0);
    expect(text).toContain("niejednoznaczna kategoria");
  });

  it("z presentations[0] kopiowane są tylko dozwolone pola (bez barcode/sku sąsiada)", async () => {
    const w = newWorld();
    installMocks(w, v2([], { newProducts: [{ ...base, name: "5900000000099 Nowy Baton", neighborProductId: "A" }] }));
    await runAndConfirm();
    const pr = upserts(w)[0].body.presentations[0];
    expect("barcode" in pr).toBe(false);
    expect("sku" in pr).toBe(false);
    expect(pr).toMatchObject({ retail_price: 9.99, stock: 12, wholesale_price: 0, _toggle: true });
  });
});

describe("#6 / #7 stawka VAT i komunikaty etapów", () => {
  const np = { name: "5900000000099 Nowy Baton 50g", ean: "5900000000099", price: 9.99, stock: 12, vatRate: 23, neighborProductId: "A" };

  it("dwie pasujące stawki o tym samym rate = błąd „niejednoznaczna stawka”, bez zakładania produktu", async () => {
    const w = newWorld();
    w.taxes = [{ id: "TAX23", rate: 23 }, { id: "TAX23B", rate: 23 }, { id: "TAX8", rate: 8 }];
    installMocks(w, v2([], { newProducts: [np] }));
    const text = await runAndConfirm();
    expect(upserts(w)).toHaveLength(0);
    expect(text).toContain("niejednoznaczna stawka");
  });

  it("assigned-taxes nie przeszło: komunikat „założony; assigned-taxes nie przeszło — ustaw VAT ręcznie dla <nazwa>”", async () => {
    const w = newWorld();
    w.failAssigned = true;
    installMocks(w, v2([], { newProducts: [np] }));
    const text = await runAndConfirm();
    expect(upserts(w)).toHaveLength(1);
    expect(text).toContain(`założony; assigned-taxes nie przeszło — ustaw VAT ręcznie dla ${np.name}`);
  });

  it("kontrola price-breakdown nie potwierdza VAT: komunikat „założony, kontrola VAT nie potwierdziła”", async () => {
    const w = newWorld();
    w.breakdownShowsVat = false;
    installMocks(w, v2([], { newProducts: [np] }));
    const text = await runAndConfirm();
    expect(text).toContain("założony, kontrola VAT nie potwierdziła");
  });
});

describe("#8 walidacja wartości z pliku", () => {
  it("odrzuca ułamkowe i ujemne delty w dostawie (v2), ułamkowe i ujemne will w spisie (v1); reszta pliku działa", async () => {
    const w = newWorld();
    w.live.set("C", product("C", "5900000000035 Sprite", 5));
    installMocks(w, v2([
      delta("A", "Cola", 2.5),
      delta("B", "Fanta", -3),
      delta("C", "Sprite", 4),
    ]));
    await open();
    expect(newText()).toContain("Odrzucone");
    expect(newText()).toContain("Cola");
    expect(newText()).toContain("Fanta");
    await clickGo("TAK, zapisz (1");
    expect(stockOf(w, "A")).toBe(20);
    expect(stockOf(w, "B")).toBe(8);
    expect(stockOf(w, "C")).toBe(9);

    const w2 = newWorld();
    closeModal();
    installMocks(w2, v1([
      { productId: "A", presentationId: "VA", name: "Cola", was: 20, will: -1 },
      { productId: "B", presentationId: "VB", name: "Fanta", was: 8, will: 3.5 },
      { productId: "A", presentationId: "VA", name: "Cola2", was: 20, will: 7 },
    ]));
    await open();
    expect(newText()).toContain("Odrzucone");
    await clickGo("TAK, zapisz (1");
    expect(stockOf(w2, "A")).toBe(7);
    expect(stockOf(w2, "B")).toBe(8);
  });

  it("wynik < 0 (v1 z ujemną deltą) odrzuca wiersz z komunikatem", async () => {
    const w = newWorld();
    installMocks(w, v1([{ productId: "A", presentationId: "VA", name: "Cola", was: 20, delta: -30 }, { productId: "B", presentationId: "VB", name: "Fanta", was: 8, will: 2 }]));
    await open();
    expect(newText()).toMatch(/Odrzucone[^]*Cola[^]*poniżej zera/);
    await clickGo("TAK, zapisz (1");
    expect(stockOf(w, "A")).toBe(20);
    expect(stockOf(w, "B")).toBe(2);
  });

  it("brak branchId w pliku = ostrzeżenie w oknie", async () => {
    const w = newWorld();
    installMocks(w, v1([{ productId: "A", presentationId: "VA", name: "Cola", was: 20, will: 15 }]));
    await open();
    expect(newText()).toContain("branchId");
    closeModal();
    const w2 = newWorld();
    installMocks(w2, v1([{ productId: "A", presentationId: "VA", name: "Cola", was: 20, will: 15 }], { branchId: "BR1" }));
    await open();
    expect(newText()).not.toContain("branchId");
  });
});


describe("runda 13: kategorie jako zbiór `categories` i duplikat ≠ niepowodzenie", () => {
  const base = { price: 9.99, stock: 12, vatRate: 23 };

  it("kandydaci tej samej marki z tym samym ZBIOREM kategorii (kolejność bez znaczenia) = jednoznaczne", async () => {
    const w = newWorld();
    w.live.get("A")!.categories = ["c1", "c2"];
    w.live.set("C2", product("C2", "5900000000100 Cola Light 330ml", 3, ["c2", "c1"]));
    installMocks(w, v2([], { newProducts: [{ ...base, name: "5900000000099 Cola Zero 500ml" }] }));
    await runAndConfirm();
    expect(upserts(w)).toHaveLength(1);
    expect(new Set(upserts(w)[0].body.categories)).toEqual(new Set(["c1", "c2"]));
  });

  it("kandydaci z różnymi zbiorami kategorii (też podzbiór) = niejednoznaczne, nie zakłada", async () => {
    const w = newWorld();
    w.live.get("A")!.categories = ["c1", "c2"];
    w.live.set("C2", product("C2", "5900000000100 Cola Light 330ml", 3, ["c1"]));
    installMocks(w, v2([], { newProducts: [{ ...base, name: "5900000000099 Cola Zero 500ml" }] }));
    const text = await runAndConfirm();
    expect(upserts(w)).toHaveLength(0);
    expect(text).toContain("niejednoznaczna kategoria");
  });

  it("opcjonalne np.categories zawęża kandydatów do tego zbioru", async () => {
    const w = newWorld();
    w.live.set("C2", product("C2", "5900000000100 Cola Light 330ml", 3, ["cat-drinks"]));
    installMocks(w, v2([], { newProducts: [{ ...base, name: "5900000000099 Cola Zero 500ml", categories: ["cat-drinks"] }] }));
    await runAndConfirm();
    expect(upserts(w)[0].body.categories).toEqual(["cat-drinks"]);
  });

  it("pominięty duplikat to osobna kategoria raportu i NIE blokuje statusu „zakończona”", async () => {
    const w = newWorld();
    w.live.set("D", product("D", "Baton stary 5900000000099", 3));
    const np = { ...base, name: "5900000000099 Nowy Baton 50g", ean: "5900000000099", neighborProductId: "A" };
    installMocks(w, v2([delta("A", "Cola", 5)], { batchId: "B-DUPSKIP", newProducts: [np] }));
    const text = await runAndConfirm();
    expect(upserts(w)).toHaveLength(1); // tylko delta A
    expect(text).toContain("Pominięte jako duplikat: 1");
    expect(text).toContain("już istnieje");
    expect(text).not.toMatch(/✗[^✗]*już istnieje/); // nie jest błędem
    expect(ls("glofox-apply-batches")).toContain("B-DUPSKIP");
    expect(ls("glofox-apply-wip")).not.toContain("B-DUPSKIP");
  });

  it("prawdziwy błąd nowego produktu nadal zostawia partię „w toku”", async () => {
    const w = newWorld();
    w.failAssigned = true;
    const np = { ...base, name: "5900000000099 Nowy Baton 50g", ean: "5900000000099", neighborProductId: "A" };
    installMocks(w, v2([delta("A", "Cola", 5)], { batchId: "B-REALFAIL", newProducts: [np] }));
    await runAndConfirm();
    expect(ls("glofox-apply-batches")).not.toContain("B-REALFAIL");
    expect(ls("glofox-apply-wip")).toContain("B-REALFAIL");
  });
});

// ───────────────── runda 16: ostrzeżenie „wygląda na już zapisane” (produkt + delta) ─────────────────

const LOG_KEY = "glofox-apply-log";
const HOUR = 3600_000;
interface LogEntry { productId: string; presentationId: string; delta: number; batchId?: string; at: number; invoiceNo?: string; supplier?: string }
const seedLog = (entries: LogEntry[]) => localStorage.setItem(LOG_KEY, JSON.stringify(entries));
const readLog = (): LogEntry[] => JSON.parse(localStorage.getItem(LOG_KEY) || "[]");
const entry = (productId: string, delta: number, ageH: number, extra: Partial<LogEntry> = {}): LogEntry => ({
  productId, presentationId: `V${productId}`, delta, batchId: "OLD-BATCH", at: Date.now() - ageH * HOUR, ...extra,
});
const checkboxFor = (name: string) =>
  [...document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')].find((c) => c.getAttribute("aria-label") === `Pomiń ${name}`);

describe("runda 16: log zapisanych wierszy i ostrzeżenie produkt+delta", () => {
  it("zapis delty trafia do logu (produkt, wariant, delta, batchId, czas, faktura/dostawca z pliku)", async () => {
    const w = newWorld();
    installMocks(w, v2([delta("A", "Cola", 5)], { batchId: "B-LOG", invoiceNo: "FS 1/26", supplier: "Trec" }));
    const t0 = Date.now();
    await runAndConfirm();
    const log = readLog();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ productId: "A", presentationId: "VA", delta: 5, batchId: "B-LOG", invoiceNo: "FS 1/26", supplier: "Trec" });
    expect(log[0].at).toBeGreaterThanOrEqual(t0);
  });

  it("ten sam produkt+delta z INNYM batchId: ostrzeżenie, domyślnie zaznaczone pominięcie; „Zapisz wszystkie” pozwala zapisać", async () => {
    const w = newWorld();
    installMocks(w, v2([delta("A", "Cola", 5)], { batchId: "B1" }));
    await runAndConfirm();
    expect(stockOf(w, "A")).toBe(25);

    closeModal();
    installMocks(w, v2([delta("A", "Cola", 5)], { batchId: "B2" }));
    await open();
    expect(newText()).toContain("wygląda na już zapisane");
    expect(checkboxFor("Cola")!.checked).toBe(true);
    expect(buttonStarting("TAK, zapisz")!.disabled).toBe(true); // wszystko pominięte
    const before = w.upsertCount;
    buttonStarting("Zapisz wszystkie")!.click();
    expect(checkboxFor("Cola")!.checked).toBe(false);
    await clickGo("TAK, zapisz (1");
    expect(w.upsertCount).toBe(before + 1);
    expect(stockOf(w, "A")).toBe(30);
  });

  it("okno wyniku rozróżnia: zapisane / pominięte jako już zapisane / duplikat produktu", async () => {
    const w = newWorld();
    w.live.set("D", product("D", "Baton stary 5900000000099", 3));
    seedLog([entry("A", 5, 1)]);
    const np = { name: "5900000000099 Nowy Baton 50g", ean: "5900000000099", price: 9.99, stock: 1, vatRate: 23, neighborProductId: "A" };
    installMocks(w, v2([delta("A", "Cola", 5), delta("B", "Fanta", 3)], { batchId: "B-3WAY", newProducts: [np] }));
    await open();
    const text = await clickGo("TAK, zapisz (1");
    expect(text).toContain("Zapisano i sprawdzono: 1 z 1");
    expect(text).toContain("Pominięte jako już zapisane: 1");
    expect(text).toContain("Pominięte jako duplikat: 1");
    expect(stockOf(w, "A")).toBe(20);
    expect(stockOf(w, "B")).toBe(11);
  });

  it("wpis starszy niż 24 h: wiersz oznaczony, ale pominięcie DOMYŚLNIE niezaznaczone", async () => {
    const w = newWorld();
    seedLog([entry("A", 5, 30)]);
    installMocks(w, v2([delta("A", "Cola", 5)], { batchId: "B-OLD" }));
    await open();
    expect(newText()).toContain("wygląda na już zapisane");
    expect(newText()).toMatch(/30 h temu/);
    expect(checkboxFor("Cola")!.checked).toBe(false);
    expect(buttonStarting("TAK, zapisz (1")).toBeTruthy();
  });

  it("TTL 7 dni: starszy wpis nie wywołuje ostrzeżenia", async () => {
    const w = newWorld();
    seedLog([entry("A", 5, 8 * 24)]);
    installMocks(w, v2([delta("A", "Cola", 5)], { batchId: "B-TTL" }));
    await open();
    expect(newText()).not.toContain("wygląda na już zapisane");
    expect(buttonStarting("TAK, zapisz (1")).toBeTruthy();
  });

  it("log ma max 500 wpisów (najstarsze wypadają) i przeterminowane są czyszczone przy zapisie", async () => {
    const w = newWorld();
    const many: LogEntry[] = Array.from({ length: 600 }, (_, i) => entry(`X${i}`, 1, 2 + i / 1000));
    many.push(entry("OLD", 1, 9 * 24));
    seedLog(many);
    installMocks(w, v2([delta("A", "Cola", 5)], { batchId: "B-MAX" }));
    await runAndConfirm();
    const log = readLog();
    expect(log.length).toBeLessThanOrEqual(500);
    expect(log.some((e) => e.productId === "A")).toBe(true);
    expect(log.some((e) => e.productId === "OLD")).toBe(false);
  });

  it("inna delta tego samego produktu nie jest podejrzana", async () => {
    const w = newWorld();
    seedLog([entry("A", 5, 1)]);
    installMocks(w, v2([delta("A", "Cola", 6)], { batchId: "B-DIFF" }));
    await open();
    expect(newText()).not.toContain("wygląda na już zapisane");
  });

  it("plik z invoiceNo: ta sama faktura = silne dopasowanie (domyślnie pomiń nawet po 30 h); inna faktura = brak ostrzeżenia", async () => {
    const w = newWorld();
    seedLog([entry("A", 5, 30, { invoiceNo: "FS 1/26", supplier: "Trec" })]);
    installMocks(w, v2([delta("A", "Cola", 5)], { batchId: "B-INV", invoiceNo: "fs 1/26", supplier: "TREC" }));
    await open();
    expect(newText()).toContain("wygląda na już zapisane");
    expect(newText()).toContain("ta sama faktura");
    expect(checkboxFor("Cola")!.checked).toBe(true);

    closeModal();
    installMocks(w, v2([delta("A", "Cola", 5)], { batchId: "B-INV2", invoiceNo: "FS 2/26", supplier: "Trec" }));
    await open();
    expect(newText()).not.toContain("wygląda na już zapisane");
  });

  it("świadome odznaczenie per wiersz: tylko odznaczony wiersz zostaje zapisany", async () => {
    const w = newWorld();
    seedLog([entry("A", 5, 1), entry("B", 3, 1)]);
    installMocks(w, v2([delta("A", "Cola", 5), delta("B", "Fanta", 3)], { batchId: "B-PICK" }));
    await open();
    expect(checkboxFor("Cola")!.checked).toBe(true);
    expect(checkboxFor("Fanta")!.checked).toBe(true);
    checkboxFor("Fanta")!.click(); // odznacz = zapisz mimo ostrzeżenia
    expect(checkboxFor("Fanta")!.checked).toBe(false);
    const text = await clickGo("TAK, zapisz (1");
    expect(stockOf(w, "A")).toBe(20);
    expect(stockOf(w, "B")).toBe(11);
    expect(text).toContain("Pominięte jako już zapisane: 1");
  });

  it("„Pomiń wszystkie podejrzane” zaznacza pominięcie także dla wpisów starszych niż 24 h", async () => {
    const w = newWorld();
    seedLog([entry("A", 5, 30), entry("B", 3, 40)]);
    installMocks(w, v2([delta("A", "Cola", 5), delta("B", "Fanta", 3)], { batchId: "B-ALL" }));
    await open();
    expect(checkboxFor("Cola")!.checked).toBe(false);
    buttonStarting("Pomiń wszystkie podejrzane")!.click();
    expect(checkboxFor("Cola")!.checked).toBe(true);
    expect(checkboxFor("Fanta")!.checked).toBe(true);
    expect(buttonStarting("TAK, zapisz")!.disabled).toBe(true);
  });

  it("plik dostawy bez batchId (np. zapis ręczny) też jest sprawdzany względem logu", async () => {
    const w = newWorld();
    seedLog([entry("A", 5, 1)]);
    installMocks(w, v2([delta("A", "Cola", 5)]));
    await open();
    expect(newText()).toContain("wygląda na już zapisane");
  });

  it("wpis z TEJ SAMEJ partii nie jest „podejrzany” (to robi idempotencja wierszy), a spis (v1) nie jest w ogóle sprawdzany", async () => {
    const w = newWorld();
    seedLog([entry("A", 5, 1, { batchId: "B-SAME" })]);
    installMocks(w, v2([delta("A", "Cola", 5)], { batchId: "B-SAME" }));
    await open();
    expect(newText()).not.toContain("wygląda na już zapisane");

    closeModal();
    seedLog([entry("A", -3, 1)]);
    installMocks(w, v1([{ productId: "A", presentationId: "VA", name: "Cola", was: 23, will: 20 }]));
    await open();
    expect(newText()).not.toContain("wygląda na już zapisane");
  });
});
