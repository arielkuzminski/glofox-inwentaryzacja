// Test na PRAWDZIWYCH PDF-ach z real_data/ (gitignore) — pomijany, gdy plików brak
// (np. w CI). Przechodzi cały tor: pdfjs → documentToText → parseInvoiceText.
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { documentToText, itemsToLines } from "../pdfText";
import { parseInvoiceText } from "../../model/invoice";

const root = resolve(__dirname, "../../..");
const pdf = (n: string) => resolve(root, "real_data", n);

async function textOf(file: string): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
    resolve(root, "node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs")
  ).href;
  const doc = await pdfjs.getDocument({
    data: new Uint8Array(readFileSync(file)),
    standardFontDataUrl: pathToFileURL(resolve(root, "node_modules/pdfjs-dist/standard_fonts")).href + "/",
  }).promise;
  return documentToText(doc as never);
}

describe("itemsToLines", () => {
  const it_ = (str: string, x: number, y: number, width = 10) => ({
    str, transform: [1, 0, 0, 8, x, y], width, height: 8,
  });

  it("grupuje wg y (od góry) i x (od lewej)", () => {
    const lines = itemsToLines([it_("b", 100, 700), it_("a", 10, 700), it_("niżej", 10, 600)]);
    expect(lines).toEqual(["a b", "niżej"]);
  });

  it("skleja przylegające itemy (rozbite diakrytyki) bez spacji", () => {
    expect(itemsToLines([it_("SPÓ", 10, 700, 20), it_("Ł", 30, 700, 6), it_("KA", 36, 700, 12)])).toEqual(["SPÓŁKA"]);
  });
});

describe.skipIf(!existsSync(pdf("FS-363.pdf")))("prawdziwy PDF: Trec FS 363", () => {
  it("daje 25 pozycji + 5 kaucji, netto 1 327,46, bez ostrzeżeń", async () => {
    const inv = parseInvoiceText(await textOf(pdf("FS-363.pdf")));
    expect(inv.lines).toHaveLength(25);
    expect(inv.deposits).toHaveLength(5);
    expect(inv.totals.net).toBe(1327.46);
    expect(inv.warnings).toEqual([]);
  });
});

describe.skipIf(!existsSync(pdf("WK-DZIK-FS-130.pdf")))("prawdziwy PDF: WK DZIK FS-130", () => {
  it("daje 15 pozycji + 4 kaucje, netto 1 519,84, bez ostrzeżeń", async () => {
    const inv = parseInvoiceText(await textOf(pdf("WK-DZIK-FS-130.pdf")));
    expect(inv.lines).toHaveLength(15);
    expect(inv.deposits).toHaveLength(4);
    expect(inv.totals.net).toBe(1519.84);
    expect(inv.warnings).toEqual([]);
  });
});

describe.skipIf(!existsSync(pdf("SFD-FS-49.pdf")))("prawdziwy PDF: SFD FS-49", () => {
  it("daje 22 pozycje + 2 kaucje z partiami, netto 702,82, bez ostrzeżeń", async () => {
    const inv = parseInvoiceText(await textOf(pdf("SFD-FS-49.pdf")));
    expect(inv.lines).toHaveLength(22);
    expect(inv.deposits).toHaveLength(2);
    expect(inv.totals.net).toBe(702.82);
    expect(inv.lines.every((l) => l.batches.length === 1)).toBe(true);
    expect(inv.warnings).toEqual([]);
  });
});

describe.skipIf(!existsSync(pdf("CCHBC-2424441187.pdf")))("prawdziwy PDF: Coca-Cola HBC 2424441187", () => {
  it("daje 4 pozycje + 4 kaucje, netto 1 672,96, unitsPerPack, bez ostrzeżeń", async () => {
    const inv = parseInvoiceText(await textOf(pdf("CCHBC-2424441187.pdf")));
    expect(inv.lines).toHaveLength(4);
    expect(inv.lines.map((l) => l.unitsPerPack)).toEqual([12, 12, 12, 6]);
    expect(inv.deposits).toHaveLength(4);
    expect(inv.totals.net).toBe(1672.96);
    expect(inv.payable).toBe(2435.74);
    expect(inv.warnings).toEqual([]);
  });
});
