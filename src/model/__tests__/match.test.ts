import { describe, it, expect } from "vitest";
import { extractEan, normalizeForMatch, rankMatches } from "../match";
import { normalizeReport } from "../../storage/file";
import type { LoadedReport, Product } from "../types";

// Mały katalog testowy z nazw z faktury FS 363 (konwencje nazw Glofoxa bywają różne:
// EAN na początku, na końcu, brak; wariant „[k]" = kaucja).
const NAMES: Record<string, string> = {
  whey: "6PAK 80 WHEY PROTEIN 908G BANANA 5902811811392",
  whey_choc: "6PAK 80 WHEY PROTEIN 908G CHOCOLATE 5902811811408",
  boom_k: "5902114082079 6PAK BOOM SHOT 80ml CHERRY-RASPBERRY [k]",
  craze_k: "6PAK CRAZE SHOT 80ml LEMON-GRAPE 5902114081959 [k]",
  craze: "6PAK CRAZE SHOT LEMON-GRAPE 80 ML 5902811804080",
  boogie_k: "BOOGIEMAN SHOT 100 ML OWOCE LEŚNE 5902114081416 [k]",
  boogie_k2: "BOOGIEMAN SHOT 100 ML CYTRYNA 5902114081423 [k]",
  d3: "6PAK EL D3 2000 IU  90cap 5902811812566",
  bar: "PROTEIN BAR COCONUT CARMEL 48G 5902114048938",
  bar_choc: "PROTEIN BAR CHOCOLATE BROWNIE 48G 5902114048945",
  citr_grape: "6PAK CITRULLINE 450g GRAPEFRUIT 5902811800001",
  citr_lemon200: "6PAK CITRULLINE 200g LEMON 5902811800002",
  glove: "6PAK GRIP GLOVES BLACK XL",
};

const catalog: Product[] = Object.entries(NAMES).map(([key, name]) => ({
  productId: key,
  name,
  presentations: [{ presentationId: "p-" + key, name: "", stock: 1, price: 10 }],
}));

const top = (line: string) => rankMatches(line, catalog)[0];

describe("extractEan", () => {
  it("wyciąga EAN z początku, końca i środka nazwy", () => {
    expect(extractEan(NAMES.boom_k)).toBe("5902114082079");
    expect(extractEan(NAMES.whey)).toBe("5902811811392");
    expect(extractEan(NAMES.craze_k)).toBe("5902114081959");
  });
  it("nie bierze za EAN gramatury ani liczby krótszej niż 8 cyfr", () => {
    expect(extractEan("6PAK 80 WHEY PROTEIN 908g BANANA")).toBeNull();
    expect(extractEan("D3 2000 IU 90cap")).toBeNull();
  });
});

describe("normalizeForMatch", () => {
  it("usuwa diakrytyki, wielkość liter, [k]/(k), EAN i jednostki", () => {
    expect(normalizeForMatch(NAMES.boogie_k)).toBe("boogieman shot owoce lesne");
    expect(normalizeForMatch("BOOGIEMAN SHOT 100ml FOREST FRUIT (k)")).toBe(
      "boogieman shot forest fruit",
    );
    expect(normalizeForMatch(NAMES.d3)).toBe("6pak el d3");
    expect(normalizeForMatch("6PAK CRAZE SHOT 80ml LEMON-GRAPE (k)")).toBe(
      "6pak craze shot lemon grape",
    );
  });
  it("nazwa z i bez jednostki w różnych zapisach normalizuje się tak samo", () => {
    expect(normalizeForMatch("SHOT 100ml X")).toBe(normalizeForMatch("SHOT 100 ML X"));
  });
});

describe("rankMatches — przypadki z FS 363", () => {
  it("identyczna nazwa z EAN w katalogu → high", () => {
    const m = top("6PAK 80 WHEY PROTEIN 908g BANANA");
    expect(m.productId).toBe("whey");
    expect(m.confidence).toBe("high");
    expect(m.score).toBeGreaterThan(0.9);
  });

  it("(k) na fakturze = wariant [k] w katalogu", () => {
    const m = top("6PAK BOOM SHOT 80ml CHERRY-RASPBERRY (k)");
    expect(m.productId).toBe("boom_k");
    expect(m.presentationId).toBe("p-boom_k");
    expect(m.confidence).toBe("high");
  });

  it("(k) nie skleja się z wersją bez [k] mimo takiej samej nazwy", () => {
    const ranked = rankMatches("6PAK CRAZE SHOT 80ml LEMON-GRAPE (k)", catalog);
    expect(ranked[0].productId).toBe("craze_k");
    expect(ranked[0].confidence).toBe("high");
    const plain = ranked.find((r) => r.productId === "craze");
    expect(plain?.confidence ?? "none").toBe("none");
    expect(plain ? plain.score : 0).toBeLessThan(ranked[0].score);
  });

  it("pozycja bez (k) nie dopasuje się do wariantu [k]", () => {
    const m = top("6PAK CRAZE SHOT 80ml LEMON-GRAPE");
    expect(m.productId).toBe("craze");
    expect(m.confidence).toBe("high");
  });

  it("inny język smaku (Forest Fruit ↔ Owoce Leśne) → ask", () => {
    const m = top("BOOGIEMAN SHOT 100ml FOREST FRUIT (k)");
    expect(m.productId).toBe("boogie_k");
    expect(m.confidence).toBe("ask");
  });

  it("brakujący prefiks marki w fakturze (D3 ↔ EL D3) → ask", () => {
    const m = top("6PAK D3 2000 IU 90cap");
    expect(m.productId).toBe("d3");
    expect(m.confidence).toBe("ask");
  });

  it("literówka w katalogu (CARAMEL ↔ CARMEL), znak & → dopasowanie", () => {
    const m = top("PROTEIN BAR COCONUT & CARAMEL 48g");
    expect(m.productId).toBe("bar");
    expect(["high", "ask"]).toContain(m.confidence);
    expect(m.score).toBeGreaterThan(0.7);
  });

  it("inna gramatura i inny smak = inny produkt → none", () => {
    const ranked = rankMatches("6PAK CITRULLINE 450g JAR LEMON", catalog);
    expect(ranked.every((r) => r.confidence === "none")).toBe(true);
    // 450g GRAPEFRUIT: ta sama gramatura, inny smak; 200g LEMON: ten sam smak, inna gramatura
    expect(ranked.find((r) => r.productId === "citr_grape")?.confidence).toBe("none");
    expect(ranked.find((r) => r.productId === "citr_lemon200")?.confidence).toBe("none");
  });

  it("rękawiczki, których nie ma w katalogu → none", () => {
    const ranked = rankMatches("RĘKAWICZKI #04 / GLOVES CLASSIC BLUE XL", catalog);
    expect(ranked.every((r) => r.confidence === "none")).toBe(true);
  });

  it("różne smaki tej samej linii nie sklejają się", () => {
    const m = top("6PAK 80 WHEY PROTEIN 908g STRAWBERRY");
    expect(m.confidence).toBe("none");
  });
});

describe("rankMatches — EAN i kształt wyniku", () => {
  it("gdy linia ma EAN, dopasowuje po EAN z pewnością high", () => {
    const m = top("coś zupełnie innego 5902811812566");
    expect(m.productId).toBe("d3");
    expect(m.confidence).toBe("high");
    expect(m.score).toBe(1);
  });

  it("przyjmuje też obiekt { name, ean }", () => {
    const m = rankMatches({ name: "nieczytelna nazwa", ean: "5902114048938" }, catalog)[0];
    expect(m.productId).toBe("bar");
    expect(m.confidence).toBe("high");
  });

  it("wynik jest posortowany malejąco, score w 0..1, zawiera productId i presentationId", () => {
    const ranked = rankMatches("6PAK BOOM SHOT 80ml CHERRY-RASPBERRY (k)", catalog);
    for (let i = 1; i < ranked.length; i++) {
      expect(ranked[i - 1].score).toBeGreaterThanOrEqual(ranked[i].score);
    }
    for (const r of ranked) {
      expect(r.score).toBeGreaterThanOrEqual(0);
      expect(r.score).toBeLessThanOrEqual(1);
      expect(r.productId).toBeTruthy();
      expect(r.presentationId).toBeTruthy();
    }
  });

  it("pusty katalog → pusta lista", () => {
    expect(rankMatches("cokolwiek", [])).toEqual([]);
  });
});

describe("zgodność wsteczna: pola faktury w LedgerEvent", () => {
  it("stary raport bez invoiceNo/supplier przechodzi normalizeReport, nowy zachowuje pola", () => {
    const raw: LoadedReport = {
      schemaVersion: 1,
      generatedAt: "2026-01-01T00:00:00Z",
      catalog: [],
      audits: [],
      ledger: [
        { id: "1", type: "DELIVERY", at: "2026-01-01", productId: "a", presentationId: "b", qty: 2, source: "manual" },
        { id: "2", type: "DELIVERY", at: "2026-01-02", productId: "a", presentationId: "b", qty: 3, source: "invoice", invoiceNo: "FS 363", supplier: "Trec" },
      ],
    };
    const r = normalizeReport(raw);
    expect(r.ledger[0].invoiceNo).toBeUndefined();
    expect(r.ledger[1].invoiceNo).toBe("FS 363");
    expect(r.settings.expiryWarnDays).toBeGreaterThan(0);
  });
});

describe("rankMatches — woda (faktura Coca-Cola HBC, bez EAN, pojemności)", () => {
  const water: Product[] = [
    "5000112680195 WODA KROPLA BESKIDU 0.5 NIEGAZ [k]",
    "Woda Kropla Beskidu 0.75L [k]",
    "WODA KROPLA BESKIDU 1.5 NIEGAZ 5000112679519 [k]",
    "WODA KROPLA BESKIDU 1.5 MUSUJĄCA [k]",
    "MONSTER 0.5 ULTRA WHITE 5056784906538 [k]",
  ].map((name, i) => ({
    productId: "w" + i,
    name,
    presentations: [{ presentationId: "p" + i, name: "", stock: 1, price: 5 }],
  }));
  const best = (n: string) => rankMatches(n, water)[0];

  it("0.5 PET trafia w 0.5 (nie 0.75 ani 1.5); PET/X12/DRS nie przeszkadzają; DRS = kaucja [k]", () => {
    const m = best("0.5 PET X12 KROPLA BESKIDU NIEGAZOW. DRS");
    expect(m.productId).toBe("w0");
    expect(m.confidence).not.toBe("none");
  });
  it("0.75 (z literówką BESKID) trafia w '0.75L' — bare 0.75 = 0.75L", () => {
    const m = best("0.75 PET X12 KROPLA BESKID NIEGAZOW DRS");
    expect(m.productId).toBe("w1");
    expect(m.confidence).not.toBe("none");
  });
  it("1.5 niegazowana trafia w 1.5 NIEGAZ, nie w MUSUJĄCĄ", () => {
    const m = best("1.5 PET X6 KROPLA BESKIDU NIEGAZOWAN DRS");
    expect(m.productId).toBe("w2");
    const mus = rankMatches("1.5 PET X6 KROPLA BESKIDU NIEGAZOWAN DRS", water).find((r) => r.productId === "w3");
    expect(mus?.confidence ?? "none").toBe("none");
  });
  it("0.5 CAN MONSTER ULTRA WHITE → MONSTER 0.5; wariant pojemnościowy 0.75L ≠ 750ml-bare różni się od 0.5", () => {
    expect(best("0.5 CAN X12 MONSTER ULTRA WHITE DRS").productId).toBe("w4");
    const wrong = rankMatches("0.5 PET X12 KROPLA BESKIDU NIEGAZOW. DRS", water).find((r) => r.productId === "w1");
    expect(wrong?.confidence ?? "none").toBe("none");
  });
});
