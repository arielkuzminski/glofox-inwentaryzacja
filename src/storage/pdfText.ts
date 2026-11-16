/// <reference types="vite/client" />
// Wyciąganie tekstu z PDF-a faktury przez pdfjs-dist.
// Biblioteka ładowana LENIWIE (dynamic import) — nie puchnie główny bundle,
// a worker leży lokalnie w dist (bez CDN, panel działa offline).

export interface TextItemLike {
  str: string;
  /** transform[4] = x, transform[5] = y (układ PDF: y rośnie w górę) */
  transform: number[];
  width?: number;
  height?: number;
  hasEOL?: boolean;
}

/** Tolerancja (w jednostkach PDF) przy uznawaniu itemów za jedną linię. */
const Y_TOLERANCE = 2.5;

/**
 * Skleja itemy jednej strony w linie wg współrzędnych: od góry do dołu, w linii od lewej.
 * Itemy przylegające do siebie (diakrytyki, ligatury — pdfjs potrafi rozbić „Ą” na osobny item)
 * łączone są bez spacji; spacja tylko gdy jest realna przerwa albo biały znak w tekście.
 */
export function itemsToLines(items: TextItemLike[]): string[] {
  interface Part { x: number; end: number; h: number; raw: string }
  const rows: { y: number; parts: Part[] }[] = [];
  for (const it of items) {
    if (!it.str || !it.str.trim()) continue;
    const x = it.transform[4];
    const y = it.transform[5];
    let row = rows.find((r) => Math.abs(r.y - y) <= Y_TOLERANCE);
    if (!row) {
      row = { y, parts: [] };
      rows.push(row);
    }
    row.parts.push({
      x,
      end: x + (it.width ?? 0),
      h: it.height || Math.abs(it.transform[3]) || 10,
      raw: it.str,
    });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map((r) => {
    const parts = r.parts.sort((a, b) => a.x - b.x);
    let out = "";
    let prev: Part | null = null;
    for (const p of parts) {
      if (prev) {
        const gap = p.x - prev.end;
        const spaced = /\s$/.test(prev.raw) || /^\s/.test(p.raw);
        if (spaced || gap > p.h * 0.12) out += " ";
      }
      out += prev ? p.raw.trim() : p.raw.trimStart();
      prev = p;
    }
    return out.trim();
  });
}

interface PdfDocumentLike {
  numPages: number;
  getPage(n: number): Promise<{
    getTextContent(): Promise<{ items: unknown[] }>;
  }>;
}

/** Tekst całego dokumentu: linie stron sklejone znakiem nowej linii. */
export async function documentToText(doc: PdfDocumentLike): Promise<string> {
  const lines: string[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const content = await page.getTextContent();
    const items = content.items.filter(
      (i): i is TextItemLike => typeof (i as TextItemLike).str === "string"
    );
    lines.push(...itemsToLines(items));
  }
  return lines.join("\n");
}

export async function extractPdfText(file: ArrayBuffer): Promise<string> {
  const pdfjs = await import("pdfjs-dist");
  const { default: workerUrl } = await import(
    "pdfjs-dist/build/pdf.worker.min.mjs?url"
  );
  pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;
  const task = pdfjs.getDocument({ data: new Uint8Array(file) });
  const doc = await task.promise;
  try {
    return await documentToText(doc);
  } finally {
    await doc.destroy();
  }
}
