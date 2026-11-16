// Parsowanie faktur dostawców z tekstu PDF (Etap 2). CZYSTE funkcje, bez DOM.
// Tekst pochodzi z src/storage/pdfText.ts (linie sklejone wg współrzędnych).
// Każdy dostawca ma własny parser w rejestrze INVOICE_PARSERS; dostawcę rozpoznajemy
// po sprzedawcy w TEKŚCIE faktury (nazwa + NIP), nigdy po nazwie pliku.
// Nieznany układ = jawny błąd, bez zgadywania.

export interface InvoiceBatch {
  batch: string;
  /** Data ważności, ISO (RRRR-MM-DD). */
  expiry: string;
  qty: number;
}

export interface InvoiceLine {
  lp: number;
  name: string;
  /** Kod CN/PKWiU, jeśli faktura go podaje. */
  cn: string | null;
  /** Symbol/kod dostawcy, jeśli jest. */
  sku: string | null;
  /** EAN z faktury (13 cyfr), jeśli jest. */
  ean: string | null;
  qty: number;
  /** Jednostka surowo z faktury: „szt.”, „Karton”, „Zgrzewka”… */
  unit: string;
  /**
   * Cena netto za `unit`. WYJĄTEK: gdy ustawione jest `unitsPerPack`, to cena netto
   * za 1 SZTUKĘ (nie za opakowanie), a `qty` liczy opakowania.
   */
  netUnit: number;
  vatRate: number;
  netValue: number;
  /** Brutto pozycji, o ile faktura je podaje (inaczej null). */
  grossValue: number | null;
  /** true gdy jednostka ≠ sztuki i nie znamy przelicznika — przelicznika NIE zgadujemy. */
  needsUnitConversion: boolean;
  /** Sztuk w opakowaniu (np. z „X12” w nazwie), gdy faktura je podaje. qty × unitsPerPack = sztuki. */
  unitsPerPack?: number;
  /** Partie i daty ważności (pusta tablica, gdy faktura ich nie ma). */
  batches: InvoiceBatch[];
}

export interface InvoiceDeposit {
  name: string;
  qty: number;
  unitPrice: number;
  value: number;
}

export interface VatBreakdownRow {
  rate: number;
  net: number;
  vat: number;
  gross: number;
}

export interface ParsedInvoice {
  parserId: string;
  invoiceNo: string;
  /** ISO (RRRR-MM-DD) */
  issueDate: string;
  supplier: string;
  lines: InvoiceLine[];
  deposits: InvoiceDeposit[];
  totals: { net: number; vat: number; gross: number };
  /** Rozbicie VAT wg stawek, rosnąco. */
  vatBreakdown: VatBreakdownRow[];
  /** „Razem do zapłaty” (brutto + kaucje), jeśli jest na fakturze. */
  payable: number | null;
  /** Rozjazdy wykryte przy walidacji — nie blokują, trzeba je pokazać użytkownikowi. */
  warnings: string[];
}

export interface InvoiceParser {
  id: string;
  supplier: string;
  detect(text: string): boolean;
  parse(text: string): ParsedInvoice;
}

export class UnknownInvoiceLayoutError extends Error {
  constructor(message = "Nieznany układ faktury — nie rozpoznano dostawcy. Użyj wklejenia CSV (EAN;nazwa;ilość).") {
    super(message);
    this.name = "UnknownInvoiceLayoutError";
  }
}

/** Faktura korygująca: import nie może jej potraktować jak dostawy (ilości mogłyby wejść z plusem). */
export class CorrectionInvoiceError extends Error {
  constructor(message = "To jest faktura korygująca — import jej nie obsługuje.") {
    super(message);
    this.name = "CorrectionInvoiceError";
  }
}

const CORRECTION_HEADER = /korygując|korekt[ay]|(?:^|[\s(])FK[\s\-/]?\d/im;

// ───────────────────────── liczby, daty, pomocnicze ─────────────────────────

/** Liczba w zapisie polskim; separator tysięcy: spacja, U+00A0, U+202F lub kropka (Coca-Cola: „1.672,96”). */
const NUM = String.raw`-?\d{1,3}(?:[ \u00a0\u202f.]\d{3})*,\d{2}`;
const QTY = String.raw`-?\d+(?:,\d+)?`;

/** „1 327,46” / „1.672,96” → 1327.46 / 1672.96; „6” → 6. Kropka bez przecinka to część dziesiętna. */
export function parsePl(s: string): number {
  const t = s.replace(/[ \u00a0\u202f]/g, "");
  return Number(t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t);
}

const grosze = (n: number) => Math.round(n * 100);
const round2 = (n: number) => Math.round(n * 100) / 100;

function isoFromPl(d: string, m: string, y: string): string {
  return `${y}-${m}-${d}`;
}

const digitsOnly = (s: string) => s.replace(/\D/g, "");

function hasSupplier(text: string, name: RegExp, nip: string): boolean {
  if (!name.test(text)) return false;
  // NIP szukamy po „NIP:” z dowolnym formatowaniem cyfr (myślniki, spacje)
  for (const m of text.matchAll(/NIP:?\s*([\d][\d\- ]{8,14}\d)/gi)) {
    if (digitsOnly(m[1]) === nip) return true;
  }
  return false;
}

/** Wiersz, który wygląda na pozycję, a nie pasuje do wzorca — nigdy nie pomijamy go po cichu. */
const unrecognizedRow = (line: string) => `Nierozpoznany wiersz: ${line}`;

const isPieces = (unit: string) => /^szt\.?$/i.test(unit.trim());

/** Wiersze tekstu, bez pustych. */
const toLines = (text: string) =>
  text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);

// ───────────────────────── wspólne: podsumowania i walidacja ─────────────────────────

interface Summary {
  totals: { net: number; vat: number; gross: number } | null;
  vatBreakdown: VatBreakdownRow[];
  payable: number | null;
}

/** „Razem: N V B”, wiersze stawek „… 5% N V B”, „Razem do zapłaty: X”. */
function parseSummary(lines: string[]): Summary {
  let totals: Summary["totals"] = null;
  const rows = new Map<number, VatBreakdownRow>();
  let payable: number | null = null;
  const totalRe = new RegExp(String.raw`Razem:\s*(${NUM})\s+(${NUM})\s+(${NUM})\s*$`);
  const rateRe = new RegExp(String.raw`(\d{1,2})%\s+(${NUM})\s+(${NUM})\s+(${NUM})\s*$`);
  const payRe = new RegExp(String.raw`Razem do zap\s*ł\s*aty:\s*(${NUM})`, "i");
  for (const l of lines) {
    let m: RegExpMatchArray | null;
    if (!totals && (m = l.match(totalRe))) {
      totals = { net: parsePl(m[1]), vat: parsePl(m[2]), gross: parsePl(m[3]) };
    } else if ((m = l.match(rateRe))) {
      const rate = Number(m[1]);
      if (!rows.has(rate)) rows.set(rate, { rate, net: parsePl(m[2]), vat: parsePl(m[3]), gross: parsePl(m[4]) });
    } else if (payable === null && (m = l.match(payRe))) {
      payable = parsePl(m[1]);
    }
  }
  return { totals, vatBreakdown: [...rows.values()].sort((a, b) => a.rate - b.rate), payable };
}

/** Walidacje wspólne dla wszystkich dostawców. */
function validate(inv: Omit<ParsedInvoice, "warnings">): string[] {
  const w: string[] = [];
  if (inv.lines.length === 0) w.push("Nie znaleziono żadnej pozycji faktury.");
  if (!inv.invoiceNo) w.push("Nie znaleziono numeru faktury.");
  if (!inv.issueDate) w.push("Nie znaleziono daty wystawienia.");

  const sumNet = inv.lines.reduce((s, l) => s + grosze(l.netValue), 0);
  if (sumNet !== grosze(inv.totals.net)) {
    w.push(`Suma netto pozycji (${(sumNet / 100).toFixed(2)}) ≠ suma netto z faktury (${inv.totals.net.toFixed(2)}).`);
  }
  for (const row of inv.vatBreakdown) {
    const s = inv.lines.filter((l) => l.vatRate === row.rate).reduce((a, l) => a + grosze(l.netValue), 0);
    if (s !== grosze(row.net)) {
      w.push(`Suma netto pozycji ze stawką ${row.rate}% (${(s / 100).toFixed(2)}) ≠ wartość z faktury (${row.net.toFixed(2)}).`);
    }
  }
  for (const l of inv.lines) {
    // cena jednostkowa bywa zaokrąglona do groszy, więc tolerancja rośnie z ilością
    const pieces = l.qty * (l.unitsPerPack ?? 1);
    if (Math.abs(pieces * l.netUnit - l.netValue) > pieces * 0.005 + 0.011) {
      w.push(
        `Pozycja ${l.lp}: ilość × cena (${pieces} × ${l.netUnit.toFixed(2)}) ≠ wartość netto ${l.netValue.toFixed(2)}.`
      );
    }
  }
  if (inv.payable !== null) {
    const dep = inv.deposits.reduce((s, d) => s + grosze(d.value), 0);
    const expected = grosze(inv.totals.gross) + dep;
    if (expected !== grosze(inv.payable)) {
      w.push(
        `Razem do zapłaty (${inv.payable.toFixed(2)}) ≠ brutto + kaucje (${(expected / 100).toFixed(2)}).`
      );
    }
  }
  return w;
}

function finish(
  base: Omit<ParsedInvoice, "warnings" | "totals" | "vatBreakdown" | "payable">,
  summary: Summary,
  /** Ostrzeżenia zebrane przy czytaniu (np. nierozpoznane wiersze) — idą na początek listy. */
  pre: string[],
  extra: (inv: Omit<ParsedInvoice, "warnings">) => string[] = () => []
): ParsedInvoice {
  if (base.lines.some((l) => l.qty < 0 || l.netValue < 0)) {
    throw new CorrectionInvoiceError(
      "To jest faktura korygująca (ujemna ilość lub wartość w pozycjach) — import jej nie obsługuje."
    );
  }
  const totals = summary.totals ?? { net: 0, vat: 0, gross: 0 };
  const inv = { ...base, totals, vatBreakdown: summary.vatBreakdown, payable: summary.payable };
  const warnings = [...pre, ...validate(inv)];
  if (!summary.totals) warnings.unshift("Nie znaleziono podsumowania „Razem” na fakturze.");
  warnings.push(...extra(inv));
  return { ...inv, warnings };
}

// ───────────────────────── Trec / Bodypak (InsERT) ─────────────────────────

const TREC_ROW = new RegExp(
  String.raw`^(\d{1,3})\s+(.*?)\s*(\d{4} \d{2} \d{2})\s+(-?\d+,\d{3})\s+(\S+)\s+(${NUM})\s+(\d{1,2})\s+(${NUM})\s+(${NUM})\s+(${NUM})$`
);
/** Linia zaczynająca się od Lp i zawierająca kod CN — wygląda jak pozycja. */
const TREC_CANDIDATE = /^\d{1,3}\s.*\b\d{4} \d{2} \d{2}\b/;
const TREC_STOP = /^(Lp\b|Strona\s+\d+\s+z\s+\d+|Ciąg dalszy|InsERT|według stawki|Podatek|Podstawowy|Razem|Słownie|Wykaz opakowań)/;

const trecBodypak: InvoiceParser = {
  id: "trec-bodypak",
  supplier: "Trec Nutrition Sp. z o.o.",
  detect: (t) => hasSupplier(t, /Trec Nutrition/i, "9581602454"),
  parse(text) {
    const lines = toLines(text);
    const items: InvoiceLine[] = [];
    const deposits: InvoiceDeposit[] = [];
    let invoiceNo = "";
    let issueDate = "";

    const full = lines.join("\n");
    invoiceNo = full.match(/Potwierdzenie sprzeda[żz]y\s+((?:FS|FV)\s*[\w/]+)/)?.[1] ?? "";
    const d = full.match(/Data wystawienia:\s*(\d{2})\.(\d{2})\.(\d{4})/);
    if (d) issueDate = isoFromPl(d[1], d[2], d[3]);

    const depStart = lines.findIndex((l) => /^Wykaz opakowa/.test(l));
    const body = depStart >= 0 ? lines.slice(0, depStart) : lines;

    const unrec: string[] = [];
    for (let i = 0; i < body.length; i++) {
      const m = body[i].match(TREC_ROW);
      if (!m) {
        if (TREC_CANDIDATE.test(body[i])) unrec.push(unrecognizedRow(body[i]));
        continue;
      }
      let name = m[2].trim();
      const next = body[i + 1];
      if (next !== undefined && !TREC_STOP.test(next) && !TREC_ROW.test(next)) {
        name = `${name} ${next}`.trim();
      }
      const unit = m[5];
      items.push({
        lp: Number(m[1]),
        name,
        cn: m[3],
        sku: null,
        ean: null,
        qty: parsePl(m[4]),
        unit,
        netUnit: parsePl(m[6]),
        vatRate: Number(m[7]),
        netValue: parsePl(m[8]),
        grossValue: parsePl(m[10]),
        needsUnitConversion: !isPieces(unit),
        batches: [],
      });
    }

    if (depStart >= 0) {
      const depRe = new RegExp(String.raw`^\d+\s+(.+?)\s+opł\.\s+(\d+,\d{3})\s+(${NUM})\s+(${NUM})$`);
      for (const l of lines.slice(depStart)) {
        const m = l.match(depRe);
        if (m) deposits.push({ name: m[1], qty: parsePl(m[2]), unitPrice: parsePl(m[3]), value: parsePl(m[4]) });
      }
    }

    return finish(
      { parserId: this.id, invoiceNo, issueDate, supplier: this.supplier, lines: items, deposits },
      parseSummary(body),
      unrec
    );
  },
};

// ───────────────────────── WK DZIK (Comarch ERP XL) ─────────────────────────

const DZIK_ROW = new RegExp(
  String.raw`^(\d{1,3})\s*(\S+)\s+(\d{13})\s+(${QTY})\s+(\S+)\s+(${NUM})\s+(${NUM})\s+(\d{1,2})%$`
);
/** Wiersz z Lp, kodem i 12–14 cyframi (EAN) — wygląda jak pozycja. */
const DZIK_CANDIDATE = /^\d{1,3}\s*\S+\s+\d{12,14}\b/;
const DZIK_STOP =
  /^(Comarch|Strona|Forma płatności|Przedmiot kaucji|Kod Cena|Lp\.|Nazwa towaru|netto|Sprzedawca|Faktura|Razem|W tym|nr\s)/;
const DZIK_DEP_ROW = new RegExp(
  String.raw`^(\d{1,2})\s+(\S+)\s+(?:(\d{13})\s+)?(${NUM})\s+(\S+)\s+(${NUM})\s+(${NUM})$`
);

const wkDzik: InvoiceParser = {
  id: "wk-dzik",
  supplier: "WK DZIK",
  detect: (t) => hasSupplier(t, /WK DZIK/, "7010633012"),
  parse(text) {
    const lines = toLines(text);
    const items: InvoiceLine[] = [];
    const deposits: InvoiceDeposit[] = [];

    const invoiceNo = lines.map((l) => l.match(/^nr\s+(\S+)/)?.[1]).find(Boolean) ?? "";
    const d = text.match(/Data wystawienia:?\s*(\d{4})-(\d{2})-(\d{2})/);
    const issueDate = d ? `${d[1]}-${d[2]}-${d[3]}` : "";

    const depStart = lines.findIndex((l) => /^Przedmiot kaucji/.test(l));
    const body = depStart >= 0 ? lines.slice(0, depStart) : lines;

    const unrec: string[] = [];
    for (let i = 0; i < body.length; i++) {
      const m = body[i].match(DZIK_ROW);
      if (!m) {
        if (DZIK_CANDIDATE.test(body[i])) unrec.push(unrecognizedRow(body[i]));
        continue;
      }
      // nazwa: linia pod wierszem + (rzadko) 1–2 linie łamania, aż do kolejnej pozycji/stopki
      const nameParts = [body[i + 1] ?? ""];
      for (let k = i + 2; k <= i + 3 && k < body.length; k++) {
        if (DZIK_STOP.test(body[k]) || DZIK_ROW.test(body[k]) || DZIK_CANDIDATE.test(body[k])) break;
        nameParts.push(body[k]);
      }
      const unit = m[5];
      items.push({
        lp: Number(m[1]),
        name: nameParts.join(" ").replace(/\s+/g, " ").trim(),
        cn: null,
        sku: m[2],
        ean: m[3],
        qty: parsePl(m[4]),
        unit,
        netUnit: parsePl(m[6]),
        vatRate: Number(m[8]),
        netValue: parsePl(m[7]),
        grossValue: null,
        needsUnitConversion: !isPieces(unit),
        batches: [],
      });
    }

    if (depStart >= 0) {
      const dl = lines.slice(depStart);
      for (let i = 0; i < dl.length; i++) {
        const m = dl[i].match(DZIK_DEP_ROW);
        if (m) {
          deposits.push({
            name: dl[i + 1] ?? m[2],
            qty: parsePl(m[4]),
            unitPrice: parsePl(m[6]),
            value: parsePl(m[7]),
          });
        }
      }
    }

    return finish(
      { parserId: this.id, invoiceNo, issueDate, supplier: this.supplier, lines: items, deposits },
      // „Razem do zapłaty” leży za sekcją kaucji, rozbicie VAT przed nią
      parseSummary(lines),
      unrec,
      (inv) => {
        // liczba opakowań w kaucji = suma ilości wierszy towarowych o tej pojemności (gdy są sztukowe)
        const w: string[] = [];
        for (const dep of inv.deposits) {
          const ml = dep.name.match(/(\d+)\s*ml/i)?.[1];
          if (!ml) continue;
          const re = new RegExp(String.raw`\b${ml}\s*ML\b`, "i");
          const matching = inv.lines.filter((l) => re.test(l.name));
          if (matching.length === 0 || !matching.every((l) => isPieces(l.unit))) continue;
          const sum = matching.reduce((s, l) => s + l.qty, 0);
          if (sum !== dep.qty) {
            w.push(`Kaucja „${dep.name}”: ${dep.qty} szt., a pozycje ${ml}ML mają razem ${sum} szt.`);
          }
        }
        return w;
      }
    );
  },
};

// ───────────────────────── SFD / Allnutrition (XLwork) ─────────────────────────

const SFD_ROW = new RegExp(
  String.raw`^(\d{8,10})\s+(${QTY})\s+(\S+)\s+(${NUM})\s+(${NUM})\s+(\d{1,2})%$`
);
/** Partia = wszystko między datą ważności a ostatnią liczbą (ilością); może mieć spacje, „/”, „-”. */
const SFD_BATCH = /^(\d{2})\.(\d{2})\.(\d{4})\s+(.+)\s+(\d+)$/;
/** Ciąg kodu kreskowego za ilością (np. „u(9AC83H*RQMTOO(”) — zawsze zawiera „(” lub „*”. */
const SFD_BARCODE_TAIL = /\s+\S*[(*]\S*$/;
const SFD_CANDIDATE = /^\d{8,10}\s+\d/;

const sfd: InvoiceParser = {
  id: "sfd",
  supplier: "SFD S.A. (Allnutrition)",
  detect: (t) => hasSupplier(t, /SFD Sp[óo]ł?ka Akcyjna|SFD Spó\s*ł\s*ka Akcyjna/i, "7543022222"),
  parse(text) {
    const lines = toLines(text);
    const items: InvoiceLine[] = [];
    const deposits: InvoiceDeposit[] = [];

    const invoiceNo = lines.map((l) => l.match(/^nr\s+(\S+)/)?.[1]).find(Boolean) ?? "";
    const d = text.match(/Data wystawienia:?\s*(\d{4})-(\d{2})-(\d{2})/);
    const issueDate = d ? `${d[1]}-${d[2]}-${d[3]}` : "";

    const depStart = lines.findIndex((l) => /^Lp\.\s+Przedmiot kaucji/.test(l));
    const body = depStart >= 0 ? lines.slice(0, depStart) : lines;

    const unrec: string[] = [];
    for (let i = 0; i < body.length; i++) {
      const m = body[i].match(SFD_ROW);
      if (!m) {
        if (SFD_CANDIDATE.test(body[i])) unrec.push(unrecognizedRow(body[i]));
        continue;
      }
      // pod wierszem: „Lp nazwa…” + dalsze linie nazwy aż do nagłówka partii
      const lpLine = body[i + 1]?.match(/^(\d{1,3})\s+(.+)$/);
      if (!lpLine) {
        unrec.push(unrecognizedRow(body[i]));
        continue;
      }
      const nameParts = [lpLine[2]];
      let j = i + 2;
      while (j < body.length && !/^Data Partia/.test(body[j]) && !SFD_ROW.test(body[j])) {
        nameParts.push(body[j]);
        j++;
      }
      const batches: InvoiceBatch[] = [];
      if (j < body.length && /^Data Partia/.test(body[j])) {
        for (j++; j < body.length; j++) {
          const b = body[j].replace(SFD_BARCODE_TAIL, "").match(SFD_BATCH);
          if (!b) break;
          batches.push({ batch: b[4], expiry: isoFromPl(b[1], b[2], b[3]), qty: Number(b[5]) });
        }
      }
      const unit = m[3];
      items.push({
        lp: Number(lpLine[1]),
        name: nameParts.join(" ").replace(/\s+/g, " ").trim(),
        cn: m[1],
        sku: null,
        ean: null,
        qty: parsePl(m[2]),
        unit,
        netUnit: parsePl(m[4]),
        vatRate: Number(m[6]),
        netValue: parsePl(m[5]),
        grossValue: null,
        needsUnitConversion: !isPieces(unit),
        batches,
      });
    }

    if (depStart >= 0) {
      const depRe = new RegExp(String.raw`^\d+\s+.+?\s+(${QTY})\s+(\S+)\s+(${NUM})\s+(${NUM})$`);
      const dl = lines.slice(depStart + 1);
      for (let i = 0; i < dl.length; i++) {
        if (/^Razem/.test(dl[i]) || /^\d[\d ]*,\d{2}\s+Warto/.test(dl[i])) break;
        const m = dl[i].match(depRe);
        if (m) {
          deposits.push({ name: dl[i + 1] ?? "", qty: parsePl(m[1]), unitPrice: parsePl(m[3]), value: parsePl(m[4]) });
        }
      }
    }

    return finish(
      { parserId: this.id, invoiceNo, issueDate, supplier: this.supplier, lines: items, deposits },
      parseSummary(lines),
      unrec,
      (inv) => {
        const w: string[] = [];
        const kaucyjne = inv.lines.filter((l) => /KAUCJA/i.test(l.name)).reduce((s, l) => s + l.qty, 0);
        const wykaz = inv.deposits.reduce((s, x) => s + x.qty, 0);
        if (kaucyjne !== wykaz) {
          w.push(`Kaucja: pozycje oznaczone KAUCJA mają razem ${kaucyjne} szt., a wykaz kaucji ${wykaz} szt.`);
        }
        for (const l of inv.lines) {
          const bq = l.batches.reduce((s, b) => s + b.qty, 0);
          if (l.batches.length > 0 && bq !== l.qty) {
            w.push(`Pozycja ${l.lp}: ilość w partiach (${bq}) ≠ ilość pozycji (${l.qty}).`);
          }
        }
        return w;
      }
    );
  },
};

// ───────────────────────── Coca-Cola HBC Polska ─────────────────────────

// Kod | Produkt | Ilość (ZGRZEWKI) | cena przed rabatem | po rabacie bez opłat | z opłatami | wartość netto | %VAT
const CCHBC_ROW = new RegExp(
  String.raw`^(\d{5,8})\s+(.+?)\s+(-?\d+)\s+(${NUM})\s+(${NUM})\s+(${NUM})\s+(${NUM})\s+(\d{1,2})%$`
);
const CCHBC_CANDIDATE = /^\d{5,8}\s+\S/;
const CCHBC_PER_PIECE = new RegExp(String.raw`^Cena zaogr[ąa]glona za sztuk[ęe]\s+(${NUM})$`, "i");
const CCHBC_DEPOSIT = new RegExp(String.raw`^(PET|CAN)\s+(\d+(?:\.\d+)?)L\s+(\d+)\s+(${NUM})\s+(${NUM})$`);
const cchbcFind = (lines: string[], re: RegExp) => lines.map((l) => l.match(re)).find(Boolean) ?? null;

const cchbc: InvoiceParser = {
  id: "cchbc",
  supplier: "Coca-Cola HBC Polska",
  detect: (t) => hasSupplier(t, /COCA-COLA HBC POLSKA/i, "5242106963"),
  parse(text) {
    const lines = toLines(text);
    const items: InvoiceLine[] = [];
    const deposits: InvoiceDeposit[] = [];
    const unrec: string[] = [];

    const invoiceNo = text.match(/Dokumentu\s+(\d{6,})/)?.[1] ?? "";
    const dIdx = lines.findIndex((l) => /Data wystawienia/.test(l));
    const d = dIdx >= 0 ? lines.slice(dIdx, dIdx + 3).join(" ").match(/(\d{2})\.(\d{2})\.(\d{4})/) : null;
    const issueDate = d ? isoFromPl(d[1], d[2], d[3]) : "";

    const depStart = lines.findIndex((l) => /^System kaucyjny/.test(l));
    const body = depStart >= 0 ? lines.slice(0, depStart) : lines;

    for (let i = 0; i < body.length; i++) {
      const m = body[i].match(CCHBC_ROW);
      if (!m) {
        if (CCHBC_CANDIDATE.test(body[i])) unrec.push(unrecognizedRow(body[i]));
        continue;
      }
      const name = m[2].trim();
      const pack = name.match(/\bX(\d+)\b/i);
      const unitsPerPack = pack ? Number(pack[1]) : undefined;
      // linie dodatkowe pod pozycją (rabat, opłaty, „Cena zaogrąglona za sztukę”) — do kolejnej pozycji
      let perPiece: number | null = null;
      for (let k = i + 1; k < body.length && !CCHBC_ROW.test(body[k]) && !CCHBC_CANDIDATE.test(body[k]); k++) {
        const c = body[k].match(CCHBC_PER_PIECE);
        if (c) {
          perPiece = parsePl(c[1]);
          break;
        }
      }
      items.push({
        lp: items.length + 1,
        name,
        cn: null,
        sku: m[1],
        ean: null,
        qty: parsePl(m[3]),
        unit: "zgrzewka",
        // „Cena zaogrąglona za sztukę” = netto za 1 sztukę (gdy znamy unitsPerPack)
        netUnit: perPiece ?? parsePl(m[6]),
        vatRate: Number(m[8]),
        netValue: parsePl(m[7]),
        grossValue: null,
        needsUnitConversion: unitsPerPack === undefined,
        ...(unitsPerPack !== undefined ? { unitsPerPack } : {}),
        batches: [],
      });
      if (perPiece === null) unrec.push(`Pozycja ${items.length}: brak „Ceny zaokrąglonej za sztukę” — wzięto cenę za opakowanie.`);
    }

    for (const l of depStart >= 0 ? lines.slice(depStart) : []) {
      const m = l.match(CCHBC_DEPOSIT);
      if (m) deposits.push({ name: `${m[1]} ${m[2]}L`, qty: Number(m[3]), unitPrice: parsePl(m[4]), value: parsePl(m[5]) });
    }

    // podsumowanie: osobne wiersze NETTO / VAT / BRUTTO dla stawki
    const net = cchbcFind(lines, new RegExp(String.raw`^Wartość netto\s+\d+\s+(${NUM})$`));
    const gross = cchbcFind(lines, new RegExp(String.raw`^Wartość faktury VAT w PLN\s+(${NUM})$`));
    const pay = cchbcFind(lines, new RegExp(String.raw`^Razem w PLN\s+(${NUM})$`));
    const rows = new Map<number, VatBreakdownRow>();
    const setRow = (rate: number, patch: Partial<VatBreakdownRow>) =>
      rows.set(rate, { ...(rows.get(rate) ?? { rate, net: 0, vat: 0, gross: 0 }), ...patch });
    for (const l of lines) {
      let m: RegExpMatchArray | null;
      if ((m = l.match(new RegExp(String.raw`^NETTO VAT\s+(\d+)\s*%\s+(${NUM})$`)))) setRow(Number(m[1]), { net: parsePl(m[2]) });
      else if ((m = l.match(new RegExp(String.raw`^VAT\s+(\d+)\s*%\s+(${NUM})$`)))) setRow(Number(m[1]), { vat: parsePl(m[2]) });
      else if ((m = l.match(new RegExp(String.raw`^BRUTTO VAT\s+(\d+)\s*%\s+(${NUM})$`)))) setRow(Number(m[1]), { gross: parsePl(m[2]) });
    }
    const vatBreakdown = [...rows.values()].sort((a, b) => a.rate - b.rate);
    const summary: Summary = {
      totals:
        net && gross
          ? { net: parsePl(net[1]), vat: round2(vatBreakdown.reduce((s, r) => s + r.vat, 0)), gross: parsePl(gross[1]) }
          : null,
      vatBreakdown,
      payable: pay ? parsePl(pay[1]) : null,
    };

    return finish(
      { parserId: this.id, invoiceNo, issueDate, supplier: this.supplier, lines: items, deposits },
      summary,
      unrec,
      (inv) => {
        // „System kaucyjny”: ilość opakowań = Σ (zgrzewki × sztuk w zgrzewce) pozycji tego typu i pojemności
        const w: string[] = [];
        for (const dep of inv.deposits) {
          const [type, cap] = dep.name.split(" ");
          const capNum = Number(cap.replace(/L$/, ""));
          const sum = inv.lines
            .filter((l) => {
              const m = l.name.match(/^(\d+(?:\.\d+)?)\s+(PET|CAN)\b/);
              return m !== null && m[2] === type && Number(m[1]) === capNum;
            })
            .reduce((s, l) => s + l.qty * (l.unitsPerPack ?? 1), 0);
          if (sum !== dep.qty) {
            w.push(`Kaucja ${dep.name}: ${dep.qty} szt., a pozycje (zgrzewki × sztuk w zgrzewce) dają ${sum} szt.`);
          }
        }
        return w;
      }
    );
  },
};

// ───────────────────────── rejestr ─────────────────────────

/** Kolejność nieistotna — detekcja wymaga nazwy I NIP-u sprzedawcy, więc parsery się wykluczają. */
export const INVOICE_PARSERS: InvoiceParser[] = [trecBodypak, wkDzik, sfd, cchbc];

export function detectInvoiceParser(
  text: string,
  parsers: InvoiceParser[] = INVOICE_PARSERS
): InvoiceParser | null {
  const hits = parsers.filter((p) => p.detect(text));
  if (hits.length > 1) {
    throw new UnknownInvoiceLayoutError(
      `Niejednoznaczny układ faktury — pasuje kilku dostawców: ${hits.map((h) => h.id).join(", ")}.`
    );
  }
  return hits[0] ?? null;
}

export function parseInvoiceText(
  text: string,
  parsers: InvoiceParser[] = INVOICE_PARSERS
): ParsedInvoice {
  if (CORRECTION_HEADER.test(text)) throw new CorrectionInvoiceError();
  const parser = detectInvoiceParser(text, parsers);
  if (!parser) throw new UnknownInvoiceLayoutError();
  return parser.parse(text);
}

// ───────────────────────── fallback CSV ─────────────────────────

export interface CsvLine {
  lp: number;
  ean: string | null;
  name: string;
  qty: number;
}

/** Wklejony tekst „EAN;nazwa;ilość” (nagłówek i puste linie pomijane). */
export function parseCsvLines(csv: string): { lines: CsvLine[]; warnings: string[] } {
  const lines: CsvLine[] = [];
  const warnings: string[] = [];
  const raw = csv.split(/\r?\n/);
  raw.forEach((row, idx) => {
    if (!row.trim()) return;
    const parts = row.split(";").map((p) => p.trim());
    if (parts.length < 3) {
      warnings.push(`Linia ${idx + 1}: oczekiwano „EAN;nazwa;ilość”.`);
      return;
    }
    const ean = parts[0];
    const qtyStr = parts[parts.length - 1];
    const name = parts.slice(1, -1).join("; ").trim();
    if (idx === 0 && /ean/i.test(ean) && !/^\d+$/.test(qtyStr)) return; // nagłówek
    const qty = Number(qtyStr.replace(",", "."));
    if (!/^\d*$/.test(ean) || !name || !Number.isFinite(qty) || qty <= 0) {
      warnings.push(`Linia ${idx + 1}: niepoprawne dane (EAN „${ean}”, ilość „${qtyStr}”).`);
      return;
    }
    lines.push({ lp: lines.length + 1, ean: ean || null, name, qty });
  });
  return { lines, warnings };
}
