// Wyciąga tekst z PDF-a faktury DOKŁADNIE tym kodem co panel (documentToText).
// Użycie: npx vite-node scripts/pdf-text.ts real_data/FS-363.pdf > out.txt
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { resolve } from "node:path";
import { documentToText } from "../src/storage/pdfText";

const file = process.argv[2];
if (!file) {
  console.error("Użycie: npx vite-node scripts/pdf-text.ts plik.pdf");
  process.exit(1);
}
const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
pdfjs.GlobalWorkerOptions.workerSrc = pathToFileURL(
  resolve("node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs")
).href;
const doc = await pdfjs.getDocument({
  data: new Uint8Array(readFileSync(file)),
  standardFontDataUrl:
    pathToFileURL(resolve("node_modules/pdfjs-dist/standard_fonts")).href + "/",
}).promise;
console.log(await documentToText(doc as never));
