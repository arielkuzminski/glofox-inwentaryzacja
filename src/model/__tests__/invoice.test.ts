import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  parseInvoiceText,
  parseCsvLines,
  detectInvoiceParser,
  INVOICE_PARSERS,
  UnknownInvoiceLayoutError,
  CorrectionInvoiceError,
  type InvoiceParser,
  type ParsedInvoice,
} from "../invoice";

const dir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");
const fixture = (n: string) => readFileSync(join(dir, n), "utf8");

// Fixtures zawierają same pozycje i podsumowania (bez danych firm). Nagłówek
// sprzedawcy — po którym parser rozpoznaje dostawcę — dokładamy w teście.
const TREC = "Sprzedawca: Nabywca:\nTrec Nutrition Sp. z o.o.\nNIP: 9581602454\n" + fixture("fs363.txt");
const DZIK = "Sprzedawca:\nWK DZIK\nSPÓŁKA Z OGRANICZONĄ\nNIP: 7010633012\n" + fixture("wkdzik-fs130.txt");
const SFD = "Sprzedawca:\nSFD Spółka Akcyjna\nNIP: 754-302-22-22\n" + fixture("sfd-fs49.txt");

const CCHBC =
  "COCA-COLA HBC POLSKA SP. Z O. O.\nNIP: 524-21-06-963\n" + fixture("cchbc-2424441187.txt");

const byLp = (inv: ParsedInvoice, lp: number) => inv.lines.find((l) => l.lp === lp)!;

describe("parseInvoiceText — rejestr dostawców", () => {
  it("rozpoznaje dostawcę po sprzedawcy w tekście, a nie po nazwie pliku", () => {
    expect(detectInvoiceParser(TREC)?.id).toBe("trec-bodypak");
    expect(detectInvoiceParser(DZIK)?.id).toBe("wk-dzik");
    expect(detectInvoiceParser(SFD)?.id).toBe("sfd");
    expect(detectInvoiceParser(CCHBC)?.id).toBe("cchbc");
  });

  it("zgłasza jawny błąd 'nieznany układ faktury' zamiast zgadywać", () => {
    expect(() => parseInvoiceText("Faktura VAT\nSprzedawca: Jakaś Firma\n1 Coś 2 szt. 3,00 6,00")).toThrow(
      UnknownInvoiceLayoutError
    );
    expect(() => parseInvoiceText("")).toThrow(/nieznany układ faktury/i);
  });

  it("sama nazwa towaru 'DZIK' u innego sprzedawcy nie uruchamia parsera WK DZIK", () => {
    const cudza = "Sprzedawca: Hurtownia X\nNIP: 1234567890\n" + fixture("wkdzik-fs130.txt");
    expect(detectInvoiceParser(cudza)).toBeNull();
  });

  it("NIP sprzedawcy jest normalizowany (myślniki, spacje)", () => {
    expect(detectInvoiceParser("SFD Spółka Akcyjna\nNIP: 7543022222")?.id).toBe("sfd");
    expect(detectInvoiceParser("SFD Spółka Akcyjna\nNIP: 754 302 22 22")?.id).toBe("sfd");
  });

  it("pozwala dodać kolejnego dostawcę przez wstrzyknięty parser", () => {
    const obcy: InvoiceParser = {
      id: "obcy",
      supplier: "Obcy",
      detect: (t) => t.includes("OBCY"),
      parse: () => ({
        parserId: "obcy", invoiceNo: "X", issueDate: "2026-01-01", supplier: "Obcy",
        lines: [], deposits: [], totals: { net: 0, vat: 0, gross: 0 }, vatBreakdown: [], payable: null, warnings: [],
      }),
    };
    expect(parseInvoiceText("OBCY", [obcy]).invoiceNo).toBe("X");
    expect(INVOICE_PARSERS.map((p) => p.id)).toEqual(["trec-bodypak", "wk-dzik", "sfd", "cchbc"]);
  });
});

describe("parser Trec / Bodypak (FS 363)", () => {
  const inv = parseInvoiceText(TREC);

  it("czyta numer, datę i dostawcę", () => {
    expect(inv.invoiceNo).toBe("FS 363/SH/KSA/11/2026");
    expect(inv.issueDate).toBe("2026-11-13");
    expect(inv.supplier).toMatch(/Trec/);
  });

  it("daje 25 pozycji i 5 kaucji", () => {
    expect(inv.lines).toHaveLength(25);
    expect(inv.lines.map((l) => l.lp)).toEqual(Array.from({ length: 25 }, (_, i) => i + 1));
    expect(inv.deposits).toHaveLength(5);
  });

  it("skleja nazwy łamane na dwie linie (także na granicy stron)", () => {
    const l17 = byLp(inv, 17); // ostatnia pozycja strony 1, nazwa kończy się linią przed stopką strony
    expect(l17.name).toBe("BOOGIEMAN SHOT 100ml BUBBLE GUM (k)");
    expect(l17.qty).toBe(24);
    expect(l17.netUnit).toBe(2.75);
    expect(l17.vatRate).toBe(5);
    expect(l17.cn).toBe("2202 99 19");
    expect(byLp(inv, 7).name).toBe("6PAK CREATINE MONOHYDRATE 300g JAR APPLE");
    expect(byLp(inv, 12).name).toBe("6PAK D3 2000 IU 90cap"); // jedna linia — nic się nie dokleja
    expect(byLp(inv, 19).name).toBe("BOOGIEMAN SHOT CAFFEINE FREE 100ml ICE TEA PEA (k)");
    expect(byLp(inv, 25).name).toBe("TREC GYM & TRAVEL BIG BAG 011 BLACK & ORANGE");
  });

  it("czyta wartości pozycji i jednostkę", () => {
    const l24 = byLp(inv, 24);
    expect(l24).toMatchObject({ qty: 72, unit: "szt.", netUnit: 2.56, vatRate: 23, netValue: 184.32, grossValue: 226.71 });
    expect(inv.lines.every((l) => !l.needsUnitConversion)).toBe(true);
  });

  it("czyta sumy i rozbicie VAT", () => {
    expect(inv.totals).toEqual({ net: 1327.46, vat: 161.65, gross: 1489.11 });
    expect(inv.vatBreakdown).toEqual([
      { rate: 5, net: 321.42, vat: 16.07, gross: 337.49 },
      { rate: 8, net: 572.05, vat: 45.76, gross: 617.81 },
      { rate: 23, net: 433.99, vat: 99.82, gross: 533.81 },
    ]);
    expect(inv.payable).toBe(1537.11);
  });

  it("czyta kaucje z wykazu opakowań zwrotnych", () => {
    expect(inv.deposits[0]).toEqual({
      name: "Opakowanie Kaucyjne plastyk (k) 003 (82079)", qty: 24, unitPrice: 0.5, value: 12,
    });
    expect(inv.deposits.reduce((s, d) => s + d.value, 0)).toBeCloseTo(48, 2);
  });

  it("nie ma ostrzeżeń, gdy wszystko się zgadza (netto pozycji = 1 327,46)", () => {
    expect(inv.warnings).toEqual([]);
    expect(inv.lines.reduce((s, l) => s + l.netValue, 0)).toBeCloseTo(1327.46, 2);
  });

  it("ostrzega, gdy suma netto pozycji rozjeżdża się z sumą faktury", () => {
    const zepsuta = TREC.replace("Razem: 1 327,46", "Razem: 1 300,00");
    expect(parseInvoiceText(zepsuta).warnings.join("\n")).toMatch(/suma netto pozycji/i);
  });

  it("ostrzega, gdy ilość × cena nie zgadza się z wartością pozycji", () => {
    const zepsuta = TREC.replace("24,000 szt. 2,75 5 66,00", "24,000 szt. 2,75 5 60,00");
    expect(parseInvoiceText(zepsuta).warnings.join("\n")).toMatch(/pozycja 17.*ilość.*cena/i);
  });

  it("ostrzega, gdy do zapłaty ≠ brutto + kaucje", () => {
    const zepsuta = TREC.replace("Razem do zapłaty: 1 537,11", "Razem do zapłaty: 1 600,00");
    expect(parseInvoiceText(zepsuta).warnings.join("\n")).toMatch(/do zapłaty/i);
  });
});

describe("parser WK DZIK (FS-130)", () => {
  const inv = parseInvoiceText(DZIK);

  it("czyta numer, datę i dostawcę", () => {
    expect(inv.invoiceNo).toBe("(S)FS-130/HURT/11/2026");
    expect(inv.issueDate).toBe("2026-11-09");
    expect(inv.supplier).toBe("WK DZIK");
  });

  it("daje 15 pozycji z EAN-em i kodem", () => {
    expect(inv.lines).toHaveLength(15);
    expect(inv.lines.every((l) => /^\d{13}$/.test(l.ean ?? ""))).toBe(true);
    expect(byLp(inv, 1)).toMatchObject({
      name: "CHIPSY KURCZAKOWE 50g", sku: "CHIPSY-KURCZAK", ean: "5904988310661", qty: 6,
      unit: "szt.", netUnit: 8.1, vatRate: 8, netValue: 48.6, cn: null, grossValue: null,
    });
  });

  it("zwraca oba wiersze z tym samym EAN-em (sumowanie robi warstwa dostaw)", () => {
    const dup = inv.lines.filter((l) => l.ean === "5904988312146");
    expect(dup.map((l) => [l.qty, l.netUnit])).toEqual([[24, 0.31], [48, 3.14]]);
  });

  it("jednostki nie-sztukowe zwraca surowo i oznacza needsUnitConversion", () => {
    expect(byLp(inv, 11)).toMatchObject({ unit: "Karton", qty: 1, needsUnitConversion: true });
    expect(byLp(inv, 12)).toMatchObject({ unit: "Zgrzewka", qty: 1, needsUnitConversion: true });
    expect(inv.lines.filter((l) => l.needsUnitConversion).map((l) => l.lp)).toEqual([11, 12]);
  });

  it("zachowuje ® i końcówkę 'SK 2' w nazwie", () => {
    expect(byLp(inv, 14).name).toBe("DZIK® ENERGY SOUR APPLE 500ML SK 2");
    expect(byLp(inv, 2).name).toBe("DZIK® BOMBA COLA-LEMON");
  });

  it("czyta sumy, rozbicie VAT i do zapłaty", () => {
    expect(inv.totals).toEqual({ net: 1519.84, vat: 317.66, gross: 1837.5 });
    expect(inv.vatBreakdown).toEqual([
      { rate: 5, net: 100, vat: 5, gross: 105 },
      { rate: 8, net: 92.7, vat: 7.42, gross: 100.12 },
      { rate: 23, net: 1327.14, vat: 305.24, gross: 1632.38 },
    ]);
    expect(inv.payable).toBe(2024.5);
  });

  it("czyta 4 kaucje, w tym wiersz bez EAN-u", () => {
    expect(inv.deposits.map((d) => [d.name, d.qty, d.unitPrice, d.value])).toEqual([
      ["Butelka 750ml", 12, 0.5, 6],
      ["Butelka 80ml", 20, 0.5, 10],
      ["Butelka 850ml", 6, 0.5, 3],
      ["Puszka 500ml", 336, 0.5, 168],
    ]);
  });

  it("liczba puszek w kaucji = suma ilości wierszy puszkowych (336) — brak ostrzeżeń", () => {
    const puszki = inv.lines.filter((l) => /500ML/.test(l.name)).reduce((s, l) => s + l.qty, 0);
    expect(puszki).toBe(336);
    expect(inv.warnings).toEqual([]);
  });

  it("ostrzega, gdy liczba puszek w kaucji nie zgadza się z pozycjami", () => {
    const zepsuta = DZIK.replace("336,00 szt. 0,50 168,00", "300,00 szt. 0,50 150,00");
    expect(parseInvoiceText(zepsuta).warnings.join("\n")).toMatch(/Puszka 500ml.*300.*336/);
  });
});

describe("parser SFD / Allnutrition (FS-49)", () => {
  const inv = parseInvoiceText(SFD);

  it("czyta numer, datę i dostawcę", () => {
    expect(inv.invoiceNo).toBe("(S)FS-49/26/HPL/09");
    expect(inv.issueDate).toBe("2026-09-03");
    expect(inv.supplier).toMatch(/SFD/);
  });

  it("daje 22 pozycje bez EAN-u, z kodem CN", () => {
    expect(inv.lines).toHaveLength(22);
    expect(inv.lines.every((l) => l.ean === null)).toBe(true);
    expect(byLp(inv, 1)).toMatchObject({
      name: "ALLNUTRITION ENERGY SHOT 80 ml KAUCJA", cn: "2202991911", qty: 12, unit: "szt.",
      netUnit: 1.94, netValue: 23.28, vatRate: 5,
    });
  });

  it("skleja nazwy z 2 i 3 linii oraz zachowuje polskie znaki", () => {
    expect(byLp(inv, 4).name).toBe("ALLNUTRITION FITKING DELICIOUS COOKIE 128 g BANANA PEANUT BUTTER");
    expect(byLp(inv, 22).name).toBe("ALLNUTRITION FITKING DELICIOUS CRUNCHEE 18 g MILK CHOCOLATE WITH COCOA CREAM");
    expect(byLp(inv, 8).name).toBe("ALLNUTRITION ENERGY MUSUJĄCE 20 tab MULTIFRUIT");
  });

  it("nie pomija towaru gratis (cena 0,01)", () => {
    expect(byLp(inv, 21)).toMatchObject({ qty: 24, netUnit: 0.01, netValue: 0.24, vatRate: 23 });
    expect(byLp(inv, 22)).toMatchObject({ qty: 40, netUnit: 0.01, netValue: 0.4, vatRate: 5 });
  });

  it("zachowuje partie i daty ważności (ISO)", () => {
    expect(byLp(inv, 1).batches).toEqual([{ batch: "L1.26", expiry: "2027-01-16", qty: 12 }]);
    expect(byLp(inv, 8).batches).toEqual([{ batch: "03.2028.104871", expiry: "2028-03-31", qty: 6 }]);
    expect(inv.lines.every((l) => l.batches.length === 1 && l.batches[0].qty === l.qty)).toBe(true);
  });

  it("czyta sumy, rozbicie VAT i do zapłaty", () => {
    expect(inv.totals).toEqual({ net: 702.82, vat: 80.94, gross: 783.76 });
    expect(inv.vatBreakdown).toEqual([
      { rate: 5, net: 118.74, vat: 5.94, gross: 124.68 },
      { rate: 8, net: 395.56, vat: 31.64, gross: 427.2 },
      { rate: 23, net: 188.52, vat: 43.36, gross: 231.88 },
    ]);
    expect(inv.payable).toBe(813.76);
  });

  it("czyta kaucje (nazwa z drugiej linii)", () => {
    expect(inv.deposits.map((d) => [d.name, d.qty, d.value])).toEqual([
      ["KAUCJA 50 GR PET", 36, 18],
      ["KAUCJA 50 GR PUSZKA", 24, 12],
    ]);
  });

  it("ilość pozycji z 'KAUCJA' w nazwie = ilość opakowań w kaucji (60) — brak ostrzeżeń", () => {
    const kaucyjne = inv.lines.filter((l) => /KAUCJA/.test(l.name)).reduce((s, l) => s + l.qty, 0);
    expect(kaucyjne).toBe(60);
    expect(inv.warnings).toEqual([]);
  });

  it("ostrzega, gdy ilości kaucyjne nie zgadzają się z wykazem kaucji", () => {
    const zepsuta = SFD.replace("1 KAUCJA 50 GR 36 szt. 0,50 18,00", "1 KAUCJA 50 GR 30 szt. 0,50 15,00");
    expect(parseInvoiceText(zepsuta).warnings.join("\n")).toMatch(/kaucj/i);
  });
});

describe("parseCsvLines — fallback EAN;nazwa;ilość", () => {
  it("czyta pozycje, pomija puste linie i nagłówek", () => {
    const r = parseCsvLines("EAN;nazwa;ilość\n5904988310661;CHIPSY KURCZAKOWE 50g;6\n\n;SHAKER 6PAK;2\n");
    expect(r.lines).toEqual([
      { lp: 1, ean: "5904988310661", name: "CHIPSY KURCZAKOWE 50g", qty: 6 },
      { lp: 2, ean: null, name: "SHAKER 6PAK", qty: 2 },
    ]);
    expect(r.warnings).toEqual([]);
  });

  it("nazwa może zawierać średnik; obsługuje CRLF i spacje", () => {
    const r = parseCsvLines("123;Nazwa; z średnikiem ; 3\r\n");
    expect(r.lines[0]).toMatchObject({ ean: "123", name: "Nazwa; z średnikiem", qty: 3 });
  });

  it("zgłasza ostrzeżenie dla linii bez poprawnej ilości i ich nie zwraca", () => {
    const r = parseCsvLines("1;A;x\n2;B;0\n3;C;-1\n4;D;5");
    expect(r.lines.map((l) => l.name)).toEqual(["D"]);
    expect(r.warnings).toHaveLength(3);
    expect(r.warnings[0]).toMatch(/Linia 1/);
  });
});

describe("utwardzenie parserów", () => {
  it("WK DZIK: nazwa towaru łamana na 2 linie jest sklejana, a kolejny wiersz nie jest połykany", () => {
    const lamana = DZIK.replace(
      "DZIK® PROTEIN BAR SALTY CARAMEL 73g",
      "DZIK® PROTEIN BAR SALTY\nCARAMEL 73g"
    );
    const inv = parseInvoiceText(lamana);
    expect(inv.lines).toHaveLength(15);
    expect(byLp(inv, 3).name).toBe("DZIK® PROTEIN BAR SALTY CARAMEL 73g");
    expect(byLp(inv, 4).name).toBe("DZIK® ENERGY TROPIC 500ML SK");
    expect(inv.warnings).toEqual([]);
  });

  it("WK DZIK: stopka strony po ostatniej pozycji nie dokleja się do nazwy", () => {
    const zeStopka = DZIK.replace(
      "Forma płatności Termin Kwota Waluta Stawka Netto VAT Brutto",
      "Comarch ERP XL, wersja 2025.1.6.3794, nr klucza 5000268226\nForma płatności Termin Kwota Waluta Stawka Netto VAT Brutto"
    );
    expect(byLp(parseInvoiceText(zeStopka), 15).name).toBe("DZIK® PROTEIN BAR BROWNIE 78g");
  });

  it("SFD: numer partii ze spacją, ukośnikiem i myślnikiem", () => {
    const tekst = SFD
      .replace("16.01.2027 L1.26 12", "16.01.2027 L1 26 12")
      .replace("31.07.2027 07.2027.3196 12", "31.07.2027 07.2027/3196 12")
      .replace("30.04.2028 AN260418 1", "30.04.2028 AN-2604 18 1");
    const inv = parseInvoiceText(tekst);
    expect(byLp(inv, 1).batches).toEqual([{ batch: "L1 26", expiry: "2027-01-16", qty: 12 }]);
    expect(byLp(inv, 10).batches).toEqual([{ batch: "07.2027/3196", expiry: "2027-07-31", qty: 12 }]);
    expect(byLp(inv, 14).batches).toEqual([{ batch: "AN-2604 18", expiry: "2028-04-30", qty: 1 }]);
    expect(inv.warnings).toEqual([]);
  });

  it("SFD: śmieciowy ciąg kodu kreskowego za ilością jest ignorowany", () => {
    const tekst = SFD.replace("16.01.2027 L1.26 12", "16.01.2027 L1 26 12 u(9AC83H*RQMTOO(");
    expect(byLp(parseInvoiceText(tekst), 1).batches).toEqual([{ batch: "L1 26", expiry: "2027-01-16", qty: 12 }]);
  });

  it("Trec: wiersz pozycji niepasujący do wzorca daje ostrzeżenie 'nierozpoznany wiersz' (obok rozjazdu sum)", () => {
    const zepsuta = TREC.replace("24,000 szt. 2,75 5 66,00", "24.000 szt. 2,75 5 66,00");
    const inv = parseInvoiceText(zepsuta);
    expect(inv.lines).toHaveLength(24);
    const w = inv.warnings.join("\n");
    expect(w).toMatch(/nierozpoznany wiersz: .*BOOGIEMAN SHOT 100ml/i);
    expect(w).toMatch(/suma netto pozycji/i);
  });

  it("WK DZIK: wiersz z niepoprawnym EAN-em daje ostrzeżenie 'nierozpoznany wiersz'", () => {
    const zepsuta = DZIK.replace("5904988310661", "590498831066");
    const inv = parseInvoiceText(zepsuta);
    expect(inv.lines).toHaveLength(14);
    expect(inv.warnings.join("\n")).toMatch(/nierozpoznany wiersz: .*CHIPSY-KURCZAK/i);
  });

  it("SFD: wiersz pozycji bez % przy VAT daje ostrzeżenie; brak linii Lp/nazwa też", () => {
    const bezProcentu = SFD.replace("2202991911 12 szt. 1,94 23,28 5%", "2202991911 12 szt. 1,94 23,28 5");
    const a = parseInvoiceText(bezProcentu);
    expect(a.lines).toHaveLength(21);
    expect(a.warnings.join("\n")).toMatch(/nierozpoznany wiersz: 2202991911 12 szt\. 1,94/i);

    const bezNazwy = SFD.replace("1 ALLNUTRITION ENERGY SHOT 80 ml\nKAUCJA\n", "");
    const b = parseInvoiceText(bezNazwy);
    expect(b.lines).toHaveLength(21);
    expect(b.warnings.join("\n")).toMatch(/nierozpoznany wiersz: 2202991911 12 szt\. 1,94/i);
  });

  it("poprawne faktury nie dają fałszywych 'nierozpoznany wiersz'", () => {
    for (const t of [TREC, DZIK, SFD]) {
      expect(parseInvoiceText(t).warnings.filter((w) => /nierozpoznany/i.test(w))).toEqual([]);
    }
  });
});

describe("faktury korygujące i ujemne ilości", () => {
  const ukladay: Array<[string, string]> = [
    ["Trec", TREC],
    ["WK DZIK", DZIK],
    ["SFD", SFD],
    ["Coca-Cola HBC", CCHBC],
  ];

  it.each(ukladay)("%s: nagłówek 'korygująca' / 'korekta' / 'FK' → CorrectionInvoiceError", (_n, t) => {
    for (const naglowek of ["Faktura korygująca nr 1", "Nota korygująca", "Korekta faktury", "FK 12/2026"]) {
      expect(() => parseInvoiceText(naglowek + "\n" + t)).toThrow(CorrectionInvoiceError);
    }
    expect(() => parseInvoiceText("Faktura korygująca\n" + t)).toThrow(/faktura korygująca — import jej nie obsługuje/i);
  });

  it("zwykłe faktury nie są brane za korygujące", () => {
    for (const [, t] of ukladay) expect(() => parseInvoiceText(t)).not.toThrow();
  });

  it("Trec: ujemna ilość i ujemna wartość → CorrectionInvoiceError (nie cichy brak wiersza)", () => {
    const t = TREC.replace("24,000 szt. 2,75 5 66,00 3,30 69,30", "-24,000 szt. 2,75 5 -66,00 -3,30 -69,30");
    expect(() => parseInvoiceText(t)).toThrow(CorrectionInvoiceError);
  });

  it("WK DZIK: ujemna ilość → CorrectionInvoiceError", () => {
    const t = DZIK.replace("24 szt. 5,84 140,16 23%", "-24 szt. 5,84 -140,16 23%");
    expect(() => parseInvoiceText(t)).toThrow(CorrectionInvoiceError);
  });

  it("SFD: ujemna ilość → CorrectionInvoiceError", () => {
    const t = SFD.replace("2202991911 12 szt. 1,94 23,28 5%", "2202991911 -12 szt. 1,94 -23,28 5%");
    expect(() => parseInvoiceText(t)).toThrow(CorrectionInvoiceError);
  });

  it("Coca-Cola HBC: ujemna ilość → CorrectionInvoiceError", () => {
    const t = CCHBC.replace("X12 MONSTER ULTRA WHITE DRS 6 67,92 47,54 51,14 306,86", "X12 MONSTER ULTRA WHITE DRS -6 67,92 47,54 51,14 -306,86");
    expect(() => parseInvoiceText(t)).toThrow(CorrectionInvoiceError);
  });

  it("ujemna sama wartość netto (ilość dodatnia) też jest korektą", () => {
    const t = TREC.replace("24,000 szt. 2,75 5 66,00", "24,000 szt. 2,75 5 -66,00");
    expect(() => parseInvoiceText(t)).toThrow(CorrectionInvoiceError);
  });
});

describe("parser liczb i stopka strony", () => {
  it("wąska spacja U+202F i twarda spacja U+00A0 jako separator tysięcy", () => {
    for (const sp of ["\u202f", "\u00a0"]) {
      const trec = parseInvoiceText(TREC.replace("Razem: 1 327,46", `Razem: 1${sp}327,46`));
      expect(trec.totals.net).toBe(1327.46);
      expect(trec.warnings).toEqual([]);
      const dzik = parseInvoiceText(DZIK.replace("Razem: 1 519,84 317,66 1 837,50", `Razem: 1${sp}519,84 317,66 1${sp}837,50`));
      expect(dzik.totals).toEqual({ net: 1519.84, vat: 317.66, gross: 1837.5 });
      expect(dzik.warnings).toEqual([]);
    }
  });

  it("Trec: stopka 'Strona N z M' nie dokleja się do nazwy ostatniej pozycji", () => {
    const t = TREC.replace("011 BLACK & ORANGE", "011 BLACK & ORANGE\nStrona 2 z 2");
    expect(byLp(parseInvoiceText(t), 25).name).toBe("TREC GYM & TRAVEL BIG BAG 011 BLACK & ORANGE");
  });
});

describe("parser Coca-Cola HBC (dokument 2424441187)", () => {
  const inv = parseInvoiceText(CCHBC);

  it("czyta numer, datę i dostawcę", () => {
    expect(inv.invoiceNo).toBe("2424441187");
    expect(inv.issueDate).toBe("2026-10-27");
    expect(inv.supplier).toMatch(/Coca-Cola HBC/i);
  });

  it("daje 4 pozycje: zgrzewki, kod dostawcy (nie EAN), unitsPerPack z nazwy, cena za sztukę", () => {
    expect(inv.lines).toHaveLength(4);
    expect(inv.lines[0]).toMatchObject({
      lp: 1, sku: "1545124", ean: null, name: "0.5 CAN X12 MONSTER ULTRA WHITE DRS", qty: 6,
      unit: "zgrzewka", unitsPerPack: 12, needsUnitConversion: false,
      netUnit: 4.26, vatRate: 23, netValue: 306.86,
    });
    expect(inv.lines.map((l) => [l.qty, l.unitsPerPack, l.netUnit, l.netValue])).toEqual([
      [6, 12, 4.26, 306.86],
      [12, 12, 1.34, 192.53],
      [24, 12, 2.1, 603.65],
      [42, 6, 2.26, 569.92],
    ]);
  });

  it("czyta sumy z kropką jako separatorem tysięcy ('1.672,96')", () => {
    expect(inv.totals).toEqual({ net: 1672.96, vat: 384.78, gross: 2057.74 });
    expect(inv.vatBreakdown).toEqual([{ rate: 23, net: 1672.96, vat: 384.78, gross: 2057.74 }]);
    expect(inv.payable).toBe(2435.74);
  });

  it("czyta tabelę 'System kaucyjny'", () => {
    expect(inv.deposits.map((d) => [d.name, d.qty, d.unitPrice, d.value])).toEqual([
      ["PET 0.50L", 144, 0.5, 72],
      ["PET 0.75L", 288, 0.5, 144],
      ["PET 1.5L", 252, 0.5, 126],
      ["CAN 0.50L", 72, 0.5, 36],
    ]);
  });

  it("kaucje zgadzają się z ilością × unitsPerPack — brak ostrzeżeń", () => {
    expect(inv.warnings).toEqual([]);
  });

  it("ostrzega, gdy ilość opakowań w kaucji nie zgadza się z pozycjami", () => {
    const t = CCHBC.replace("PET 0.75L 288 0,50 144,00", "PET 0.75L 300 0,50 150,00");
    expect(parseInvoiceText(t).warnings.join("\n")).toMatch(/PET 0\.75L.*300.*288/);
  });

  it("brak 'X12' w nazwie → bez unitsPerPack i needsUnitConversion=true (nie zgadujemy)", () => {
    const t = CCHBC.replace("0.5 PET X12 KROPLA BESKIDU", "0.5 PET KROPLA BESKIDU");
    const l = parseInvoiceText(t).lines[1];
    expect(l.unitsPerPack).toBeUndefined();
    expect(l.needsUnitConversion).toBe(true);
  });

  it("wiersz pozycji niepasujący do wzorca → 'nierozpoznany wiersz'", () => {
    const t = CCHBC.replace("306,86 23%", "306,86 23");
    expect(parseInvoiceText(t).warnings.join("\n")).toMatch(/nierozpoznany wiersz: 1545124/i);
  });
});
