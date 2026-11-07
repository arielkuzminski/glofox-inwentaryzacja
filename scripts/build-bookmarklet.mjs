// Minifikuje most danych (src/bridge/glofox-grab.bookmarklet.js) i emituje
// gotowy do przeciągnięcia link `javascript:` jako moduł TS, którego używa
// zakładka „Pobierz dane". esbuild jest już w zależnościach (przez Vite).
import { transform } from "esbuild";
import { readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const out = resolve(root, "src/bridge/bookmarklet.generated.ts");

// eksport → plik źródłowy: pobranie snapshotu oraz zapis stanów do Glofoxa.
const BRIDGES = {
  BOOKMARKLET: "src/bridge/glofox-grab.bookmarklet.js",
  APPLY_BOOKMARKLET: "src/bridge/glofox-apply.bookmarklet.js",
};

let ts =
  "// AUTO-GENEROWANE przez scripts/build-bookmarklet.mjs — NIE edytuj ręcznie.\n" +
  "// Źródła: src/bridge/glofox-grab.bookmarklet.js, glofox-apply.bookmarklet.js\n";
for (const [name, rel] of Object.entries(BRIDGES)) {
  const code = await readFile(resolve(root, rel), "utf8");
  const { code: min } = await transform(code, { minify: true, loader: "js" });
  // javascript: URL jest URI-dekodowany przy odpaleniu, więc encodeURIComponent
  // bezpiecznie chroni znaki specjalne w zminifikowanym kodzie.
  const url = "javascript:" + encodeURIComponent(min.trim());
  ts += `export const ${name} = ${JSON.stringify(url)};\n`;
  console.log(`[bookmarklet] ${name}: ${min.length} B kodu`);
}

await writeFile(out, ts, "utf8");
