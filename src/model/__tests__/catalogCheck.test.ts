import { describe, it, expect } from "vitest";
import type { Product } from "../types";
import { checkCatalog } from "../catalogCheck";

let n = 0;
function p(name: string): Product {
  n += 1;
  return {
    productId: `P${n}`,
    name,
    presentations: [{ presentationId: `V${n}`, name: "", stock: 1, price: 5 }],
  };
}

const CRAZE_K = "6PAK CRAZE SHOT 80ml LEMON-GRAPE 5902114081959 [k]";
const CRAZE = "6PAK CRAZE SHOT LEMON-GRAPE 80 ML 5902811804080";

describe("checkCatalog — duplikaty", () => {
  it("pusty katalog nie daje żadnych uwag", () => {
    expect(checkCatalog([])).toEqual({
      duplicates: [],
      conventions: [],
      suspicious: [],
    });
  });

  it("ten sam EAN w dwóch produktach to duplikat (błąd)", () => {
    const a = p("5900617013064 Baton proteinowy");
    const b = p("Baton orzechowy 5900617013064");
    const r = checkCatalog([a, b]);
    const d = r.duplicates.filter((x) => x.kind === "ean");
    expect(d).toHaveLength(1);
    expect(d[0].severity).toBe("error");
    expect(d[0].items.map((i) => i.productId)).toEqual([a.productId, b.productId]);
  });

  it("para „X [k]” i „X” bez [k] (inne EAN, inna kolejność słów) to informacja o kaucji, nie błąd", () => {
    const a = p(CRAZE_K);
    const b = p(CRAZE);
    const r = checkCatalog([a, b]);
    expect(r.duplicates.filter((x) => x.severity === "error")).toHaveLength(0);
    const info = r.duplicates.filter((x) => x.kind === "name");
    expect(info).toHaveLength(1);
    expect(info[0].severity).toBe("info");
    expect(info[0].note).toMatch(/kaucj/i);
    expect(info[0].items).toHaveLength(2);
  });

  it("dwa produkty o tej samej nazwie i oba z [k] to duplikat", () => {
    const r = checkCatalog([
      p("6PAK CRAZE SHOT 80ml LEMON-GRAPE 5902114081959 [k]"),
      p("6PAK CRAZE SHOT 80ML LEMON-GRAPE 5902114081960 (k)"),
    ]);
    const d = r.duplicates.filter((x) => x.kind === "name");
    expect(d).toHaveLength(1);
    expect(d[0].severity).toBe("error");
  });

  it("normalizacja ignoruje wielkość liter, diakrytyki i podwójne spacje", () => {
    const r = checkCatalog([
      p("5900000000011 Żółta  Gruszka 500ml"),
      p("zolta gruszka 500 ML 5900000000028"),
    ]);
    expect(r.duplicates.filter((x) => x.kind === "name" && x.severity === "error")).toHaveLength(1);
  });

  it("różne produkty nie są duplikatami", () => {
    const r = checkCatalog([p("5900000000011 Cola 500ml"), p("5900000000028 Fanta 500ml")]);
    expect(r.duplicates).toEqual([]);
  });
});

describe("checkCatalog — konwencje nazw", () => {
  it("flaguje odstępstwa od dominującej konwencji EAN jako info", () => {
    const s1 = p("5902114082079 6PAK BOOM SHOT 80ml MANGO");
    const s2 = p("5902114082086 6PAK BOOM SHOT 80ml APPLE");
    const e = p("6PAK BESTIA SHOT 80ml TROPICAL 5902811812283");
    const r = checkCatalog([s1, s2, e]);
    expect(r.conventions).toHaveLength(1);
    expect(r.conventions[0].productId).toBe(e.productId);
    expect(r.conventions[0].issue).toMatch(/na końcu/);
    expect(r.conventions[0].issue).toMatch(/na początku/);
  });

  it("katalog w jednej konwencji nie daje uwag o konwencji", () => {
    const r = checkCatalog([p("5900000000011 Cola"), p("5900000000028 Fanta")]);
    expect(r.conventions).toEqual([]);
  });

  it("produkty z listy wyjątków nie wpływają na konwencję", () => {
    const r = checkCatalog([
      p("5900000000011 Cola"),
      p("5900000000028 Fanta"),
      p("Karta Członkowska"),
      p("Kaucja butelka"),
    ]);
    expect(r.conventions).toEqual([]);
  });
});

describe("checkCatalog — podejrzane", () => {
  it("nazwa zaczynająca się od sieroty (LLNUTRITION) jest podejrzana", () => {
    const x = p("LLNUTRITION SHAKER 600ML 5900000000011");
    const r = checkCatalog([x]);
    expect(r.suspicious.some((s) => s.productId === x.productId && /sierot|prefiks/i.test(s.issue))).toBe(true);
  });

  it("marka powtarzająca się w ≥3 produktach nie jest sierotą, ale jej literówka tak", () => {
    const brand = ["CITRULLINE", "AAKG", "ENERGY"].map((x, i) => p(`ALLNUTRITION ${x} 590283773000${i}`));
    const typo = p("LLNUTRITION SHAKER 600ML 5902837736457");
    const r = checkCatalog([...brand, typo]);
    const flagged = r.suspicious.filter((s) => /sierot/i.test(s.issue)).map((s) => s.productId);
    expect(flagged).toEqual([typo.productId]);
  });

  it("podwójne spacje są podejrzane", () => {
    const x = p("5900000000011 Cola  500ml");
    const r = checkCatalog([x]);
    expect(r.suspicious.some((s) => s.productId === x.productId && /spacj/i.test(s.issue))).toBe(true);
  });

  it("brak EAN w produkcie fizycznym jest podejrzany", () => {
    const x = p("Baton bez kodu");
    const r = checkCatalog([x]);
    expect(r.suspicious.some((s) => s.productId === x.productId && /EAN/.test(s.issue))).toBe(true);
  });

  it("brak EAN w usługach i kaucjach nie jest podejrzany", () => {
    const names = ["Karta Członkowska", "Zamrożenie", "Wejście jednorazowe", "Anulowanie blokady", "Kłódka", "Kaucja za butelkę"];
    const r = checkCatalog(names.map(p));
    expect(r.suspicious).toEqual([]);
  });

  it("zwykły produkt z EAN nie jest podejrzany", () => {
    expect(checkCatalog([p("COCA-COLA 500ml 5449000000996")]).suspicious).toEqual([]);
  });
});
