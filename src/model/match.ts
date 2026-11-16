// Dopasowanie pozycji faktury do katalogu Glofoxa (czysty kod, bez I/O).
//
// Faktury dostawców nie mają EAN, a nazwy w katalogu bywają zapisane inaczej
// (EAN na początku/końcu, inny język smaku, literówki, wariant „[k]" = kaucja).
// Zasada nadrzędna: lepiej zapytać użytkownika niż skleić dwa różne produkty —
// różny smak, gramatura albo wariant [k] to RÓŻNE produkty (confidence „none").

import { stripEan } from "../storage/franchise";

export type MatchConfidence = "high" | "ask" | "none";

export interface Match {
  productId: string;
  presentationId: string;
  /** 0..1 — podobieństwo (Dice po tokenach, z karami za konflikty). */
  score: number;
  /** high = można przyjąć automatycznie, ask = zapytaj użytkownika, none = to nie to. */
  confidence: MatchConfidence;
}

export interface InvoiceLine {
  name: string;
  ean?: string;
}

interface CatalogProduct {
  productId: string;
  name: string;
  presentations: { presentationId: string; name: string }[];
}

const EAN_RE = /(^|\s)(\d{8,14})(?=\s|$)/;

/** EAN (8–14 cyfr jako osobne słowo) z nazwy; null gdy brak. Gramatury nie są EAN-em. */
export function extractEan(name: string): string | null {
  const m = EAN_RE.exec(name);
  return m ? m[2] : null;
}

function foldDiacritics(s: string): string {
  return s
    .replace(/ł/g, "l")
    .replace(/Ł/g, "L")
    .normalize("NFD")
    .replace(/\p{M}/gu, "");
}

const K_RE = /[[(]\s*k\s*[\])]/i;
const SIZE_RE = /(\d+(?:[.,]\d+)?)\s*(ml|kg|mg|g|l|szt|caps|cap|tabs|tab|iu)(?![a-z0-9])/g;
/** Słowa bez znaczenia dla tożsamości produktu (opis opakowania). */
const NOISE = new Set(["jar", "szt"]);
/** Dodatkowy szum tylko w rankingu (opakowanie i rodzaj towaru); normalizeForMatch go NIE usuwa. */
const RANK_NOISE = new Set(["pet", "can", "woda"]);
/** „X12", „X6" — liczba sztuk w zgrzewce, nie tożsamość produktu. */
const PACK_RE = /^x\d+$/;
/** DRS (system kaucyjny) na fakturze = wariant [k] w katalogu. */
const DRS_RE = /(^|[^a-z0-9])drs([^a-z0-9]|$)/;

interface Parsed {
  tokens: string[];
  /** jednostka → liczba, np. { ml: "80", cap: "90" } */
  sizes: Map<string, string>;
  kaucja: boolean;
}

/**
 * `forRank` włącza reguły tylko dla dopasowania faktury (DRS=[k], litry→ml, X12, PET/CAN);
 * normalizeForMatch zostaje stabilne — kopia jego logiki siedzi w bookmarkletcie (pilnuje jej test).
 */
function parse(name: string, forRank = false): Parsed {
  let s = foldDiacritics(stripEan(name)).toLowerCase();
  const kaucja = K_RE.test(s) || (forRank && DRS_RE.test(s));
  s = s.replace(new RegExp(K_RE.source, "gi"), " ");
  const sizes = new Map<string, string>();
  s = s.replace(SIZE_RE, (_m, num: string, unit: string) => {
    const n = num.replace(",", ".");
    // litry sprowadzamy do ml, żeby „0.75L" = „750ml"
    if (forRank && unit === "l") sizes.set("ml", String(Math.round(Number(n) * 1000)));
    else {
      const u = unit === "caps" ? "cap" : unit === "tabs" ? "tab" : unit;
      sizes.set(u, n.replace(/^0+(?=\d)/, ""));
    }
    return " ";
  });
  // gołe liczby dziesiętne bez jednostki („0.5", „1.5") w nazwie napoju = litry
  if (forRank) {
    s = s.replace(/(?<![\w.,])(\d+[.,]\d+)(?![\w.,])/g, (_m, num: string) => {
      if (!sizes.has("ml")) sizes.set("ml", String(Math.round(Number(num.replace(",", ".")) * 1000)));
      return " ";
    });
  }
  const tokens = s
    .split(/[^a-z0-9]+/)
    .filter(
      (t) => t && !NOISE.has(t) && !(forRank && (RANK_NOISE.has(t) || PACK_RE.test(t) || t === "drs")),
    );
  return { tokens, sizes, kaucja };
}

/**
 * Nazwa sprowadzona do porównywalnej postaci: bez diakrytyków, małe litery,
 * bez [k]/(k), EAN i jednostek (ml/g/szt/cap/iu…). Tokeny rozdzielone spacją.
 */
export function normalizeForMatch(name: string): string {
  return parse(name).tokens.join(" ");
}

// Smaki zapisywane po angielsku (faktura) i po polsku (katalog). Tłumaczenie
// daje najwyżej „ask" — tłumaczenie bywa mylące, więc człowiek potwierdza.
const ALIASES: { canon: string; en: string[][]; pl: string[][] }[] = [
  { canon: "forestfruit", en: [["forest", "fruit"], ["forest", "fruits"]], pl: [["owoce", "lesne"]] },
  { canon: "lemon", en: [["lemon"]], pl: [["cytryna"], ["cytrynowy"]] },
  { canon: "grapefruit", en: [["grapefruit"]], pl: [["grejpfrut"], ["grejpfrutowy"]] },
  { canon: "raspberry", en: [["raspberry"]], pl: [["malina"], ["malinowy"]] },
  { canon: "strawberry", en: [["strawberry"]], pl: [["truskawka"], ["truskawkowy"]] },
  { canon: "banana", en: [["banana"]], pl: [["banan"], ["bananowy"]] },
  { canon: "chocolate", en: [["chocolate"]], pl: [["czekolada"], ["czekoladowy"]] },
  { canon: "vanilla", en: [["vanilla"]], pl: [["wanilia"], ["waniliowy"]] },
  { canon: "orange", en: [["orange"]], pl: [["pomarancza"], ["pomaranczowy"]] },
  { canon: "blueberry", en: [["blueberry"]], pl: [["borowka"], ["jagoda"]] },
  { canon: "apple", en: [["apple"]], pl: [["jablko"], ["jablkowy"]] },
  { canon: "peach", en: [["peach"]], pl: [["brzoskwinia"], ["brzoskwiniowy"]] },
  { canon: "cherry", en: [["cherry"]], pl: [["wisnia"], ["wisniowy"], ["czeresnia"]] },
  { canon: "coconut", en: [["coconut"]], pl: [["kokos"], ["kokosowy"]] },
  { canon: "grape", en: [["grape"]], pl: [["winogrono"], ["winogronowy"]] },
];

interface Canon {
  tokens: string[];
  /** canon → język, w którym smak był zapisany */
  langs: Map<string, "en" | "pl">;
}

function findSub(tokens: string[], sub: string[]): number {
  for (let i = 0; i + sub.length <= tokens.length; i++) {
    if (sub.every((t, j) => tokens[i + j] === t)) return i;
  }
  return -1;
}

function canonicalize(tokens: string[]): Canon {
  let out = tokens.slice();
  const langs = new Map<string, "en" | "pl">();
  for (const a of ALIASES) {
    for (const lang of ["en", "pl"] as const) {
      for (const phrase of a[lang]) {
        let i = findSub(out, phrase);
        while (i >= 0) {
          out = [...out.slice(0, i), "@" + a.canon, ...out.slice(i + phrase.length)];
          langs.set(a.canon, lang);
          i = findSub(out, phrase);
        }
      }
    }
  }
  return { tokens: out, langs };
}

/** „niegaz" ↔ „niegazow"/„niegazowan": krótszy (≥ 5 znaków) jest początkiem dłuższego. */
function isStem(a: string, b: string): boolean {
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  return short.length >= 5 && short !== long && long.startsWith(short);
}

function editDistanceAtMost1(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  if (a.length === b.length) {
    if (a.slice(i + 1) === b.slice(i + 1)) return true; // podmiana
    return a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2); // przestawienie
  }
  const [long, short] = a.length > b.length ? [a, b] : [b, a];
  return long.slice(i + 1) === short.slice(i); // wstawienie/usunięcie
}

const W_EXACT = 1;
const W_FUZZY = 0.9;
const W_TRANSLATED = 0.85;

function compare(
  line: Parsed,
  cat: Parsed,
): { score: number; confidence: MatchConfidence } {
  const L = canonicalize(line.tokens);
  const C = canonicalize(cat.tokens);
  const lt = L.tokens.slice();
  const ct = C.tokens.slice();
  let credit = 0;
  let translated = false;

  // 1) dokładne trafienia
  for (let i = lt.length - 1; i >= 0; i--) {
    const j = ct.indexOf(lt[i]);
    if (j < 0) continue;
    const tok = lt[i];
    if (tok.startsWith("@")) {
      const canon = tok.slice(1);
      if (L.langs.get(canon) !== C.langs.get(canon)) {
        translated = true;
        credit += W_TRANSLATED;
      } else credit += W_EXACT;
    } else credit += W_EXACT;
    lt.splice(i, 1);
    ct.splice(j, 1);
  }
  // 2) literówki (odległość 1, słowa ≥ 6 znaków)
  for (let i = lt.length - 1; i >= 0; i--) {
    if (lt[i].startsWith("@") || lt[i].length < 5) continue;
    const j = ct.findIndex(
      (t) =>
        !t.startsWith("@") &&
        ((t.length >= 6 && lt[i].length >= 6 && editDistanceAtMost1(lt[i], t)) || isStem(lt[i], t)),
    );
    if (j < 0) continue;
    credit += W_FUZZY;
    lt.splice(i, 1);
    ct.splice(j, 1);
  }

  const total = L.tokens.length + C.tokens.length;
  let score = total === 0 ? 0 : (2 * credit) / total;

  // twarde konflikty = inny produkt
  let sizeConflict = false;
  let sizeMissing = false;
  const units = new Set([...line.sizes.keys(), ...cat.sizes.keys()]);
  for (const u of units) {
    const a = line.sizes.get(u);
    const b = cat.sizes.get(u);
    if (a !== undefined && b !== undefined) {
      if (Number(a) !== Number(b)) sizeConflict = true;
    } else sizeMissing = true;
  }
  const kaucjaConflict = line.kaucja !== cat.kaucja;
  const flavorConflict = lt.length > 0 && ct.length > 0; // obie strony mają coś, czego nie ma druga

  if (sizeConflict || kaucjaConflict || flavorConflict) {
    return { score: Math.min(score, 0.3), confidence: "none" };
  }
  if (score < 0.5) return { score, confidence: "none" };

  const lineExtra = lt.length > 0;
  const catExtra = ct.length > 0;
  const certain = !translated && !lineExtra && !catExtra && !sizeMissing;
  return { score, confidence: certain ? "high" : "ask" };
}

/**
 * Lista kandydatów z katalogu posortowana malejąco po score. Gdy linia ma EAN
 * (pole `ean` lub w nazwie), a katalog ma produkt z tym EAN → score 1, high.
 * Zwraca do `limit` pozycji z score > 0 (domyślnie 20).
 */
export function rankMatches(
  line: string | InvoiceLine,
  catalog: CatalogProduct[],
  limit = 20,
): Match[] {
  const name = typeof line === "string" ? line : line.name;
  const ean = (typeof line === "string" ? null : line.ean) ?? extractEan(name);
  const parsedLine = parse(name, true);
  const out: Match[] = [];

  for (const p of catalog) {
    const catParsed = parse(p.name, true);
    const byEan = ean !== null && extractEan(p.name) === ean;
    const cmp = byEan ? { score: 1, confidence: "high" as const } : compare(parsedLine, catParsed);
    if (cmp.score <= 0) continue;
    for (const pr of p.presentations) {
      out.push({
        productId: p.productId,
        presentationId: pr.presentationId,
        score: cmp.score,
        confidence: cmp.confidence,
      });
    }
  }
  const order = { high: 0, ask: 1, none: 2 } as const;
  out.sort((a, b) => b.score - a.score || order[a.confidence] - order[b.confidence]);
  return out.slice(0, limit);
}
