/*
 * E2E importu faktur PDF w prawdziwej przeglądarce (zakładka Dostawy).
 * Uruchamia `npm run dev` sam, wgrywa PRAWDZIWE PDF-y z real_data/ (poza gitem),
 * sprawdza liczbę wierszy, nagłówek faktury, lokalny worker pdf.js (brak requestów poza
 * localhost) i brak błędów w konsoli. Dla FS-363 dodatkowo ładuje realny snapshot i
 * wypisuje rozkład matched/ask/new (test jakości dopasowania na realnych danych).
 *
 * UŻYCIE: node scripts/e2e-pdf.mjs   (zmienne: PORT, BASE_URL — gdy panel już stoi)
 * Chrome: pełny chrome-linux64 z ~/.cache/ms-playwright (headless shell nie wstaje w WSL;
 * pakiety: libnspr4 libnss3 libasound2).
 */
import { chromium } from "playwright";
import { execFileSync, spawn } from "node:child_process";
import net from "node:net";
import { strict as assert } from "node:assert";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PORT = process.env.PORT ?? "5183";
const BASE_URL = process.env.BASE_URL ?? `http://localhost:${PORT}`;
const RD = resolve(ROOT, "real_data");
const SNAP = resolve(RD, "glofox-snapshot-2026-06-30.json");
const CASES = [
  { file: "FS-363.pdf", rows: 25, label: "FS 363 (Trec/Bodypak)" },
  { file: "WK-DZIK-FS-130.pdf", rows: 15, label: "WK DZIK FS 130" },
  { file: "SFD-FS-49.pdf", rows: 22, label: "SFD FS 49" },
];
const log = (...a) => console.log("•", ...a);

function findChromium() {
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH ?? resolve(homedir(), ".cache/ms-playwright");
  if (!existsSync(base)) return null;
  const dir = readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort().pop();
  const bin = dir && resolve(base, dir, "chrome-linux64/chrome");
  return bin && existsSync(bin) ? bin : null;
}

for (const f of [SNAP, ...CASES.map((c) => resolve(RD, c.file))]) {
  if (!existsSync(f)) {
    console.error(`Brak ${f} — potrzebne realne dane w real_data/ (poza gitem).`);
    process.exit(1);
  }
}

let dev = null;
/** Ubija całą grupę procesów vite (detached) — nie zostaje sierota na porcie. */
function killDev() {
  if (!dev || dev.pid === undefined) return;
  try {
    process.kill(-dev.pid, "SIGTERM");
  } catch {
    /* już zakończony */
  }
  dev = null;
}
process.on("SIGINT", () => {
  killDev();
  process.exit(130);
});
process.on("SIGTERM", () => {
  killDev();
  process.exit(143);
});

const portFree = (port) =>
  new Promise((res) => {
    const sock = net.connect({ port: Number(port), host: "127.0.0.1" });
    sock.once("connect", () => (sock.destroy(), res(false)));
    sock.once("error", () => res(true));
  });

let failed = false;
let browser = null;
try {
  if (!process.env.BASE_URL) {
    if (!(await portFree(PORT))) {
      console.error(`Port ${PORT} jest zajęty — ustaw inny PORT albo zabij stary serwer.`);
      process.exit(1);
    }
    // bookmarklety są generowane przez npm; vite odpalamy BEZPOŚREDNIO (bez pośredniczącego npm/sh),
    // w osobnej grupie procesów, żeby dało się go zabić razem z potomkami
    execFileSync("node", ["scripts/build-bookmarklet.mjs"], { cwd: ROOT, stdio: "ignore" });
    dev = spawn(resolve(ROOT, "node_modules/.bin/vite"), ["--port", PORT, "--strictPort"], {
      cwd: ROOT,
      stdio: "pipe",
      detached: true,
    });
    let out = "";
    dev.stdout.on("data", (d) => (out += d));
    dev.stderr.on("data", (d) => (out += d));
    const t0 = Date.now();
    while (!/Local:/.test(out)) {
      if (Date.now() - t0 > 30000 || dev.exitCode !== null) throw new Error("dev server nie wstał:\n" + out);
      await new Promise((r) => setTimeout(r, 200));
    }
    log(`dev server na :${PORT}`);
  }

  const executablePath = findChromium() ?? undefined;
  browser = await chromium.launch(executablePath ? { executablePath } : {});
  for (const c of CASES) {
    const page = await browser.newPage();
    const external = [];
    const problems = [];
    page.on("request", (r) => {
      const u = new URL(r.url());
      if (!["localhost", "127.0.0.1"].includes(u.hostname) && !["data:", "blob:"].includes(u.protocol)) external.push(r.url());
    });
    page.on("response", (r) => r.status() >= 400 && problems.push(`HTTP ${r.status()} ${r.url()}`));
    page.on("console", (m) => m.type() === "error" && !/Failed to load resource/.test(m.text()) && problems.push("console: " + m.text()));
    page.on("pageerror", (e) => problems.push("pageerror: " + e.message));

    await page.goto(BASE_URL, { waitUntil: "networkidle" });
    // Bez katalogu import jest zablokowany — każda faktura jest dopasowywana do realnego snapshotu.
    await page.setInputFiles('input[type="file"]', SNAP);
    await page.locator("p.ok").first().waitFor();
    await page.getByRole("button", { name: "Dostawy" }).click();
    await page.getByLabel("Plik z pozycjami").setInputFiles(resolve(RD, c.file));
    const rows = page.getByTestId("import-row");
    try {
      await rows.first().waitFor({ timeout: 20000 });
    } catch {
      problems.push("brak wierszy; komunikat: " + ((await page.locator("p.warn").allTextContents()).join(" | ") || "(brak)"));
    }
    const n = await rows.count();
    const no = await page.getByLabel("Numer faktury").inputValue().catch(() => "");
    const sup = await page.getByLabel("Dostawca").inputValue().catch(() => "");
    const date = await page.getByLabel("Data faktury").inputValue().catch(() => "");
    log(`${c.label}: wierszy ${n} (oczekiwano ${c.rows}), nr „${no}”, dostawca „${sup}”, data ${date}`);
    const warns = await page.locator("p.warn").allTextContents();
    if (warns.length) log("  ostrzeżenia parsera:", warns.join(" | "));

    {
      const statuses = await rows.evaluateAll((trs) => trs.map((tr) => tr.querySelectorAll("td")[3]?.textContent?.trim()));
      const dist = statuses.reduce((a, s) => ((a[s] = (a[s] ?? 0) + 1), a), {});
      log("  rozkład dopasowania na realnym snapshocie:", JSON.stringify(dist));
      if (c.file !== "FS-363.pdf") {
        // szczegóły tylko dla FS 363; reszta — sam rozkład
      }
      const names = await rows.evaluateAll((trs) =>
        trs.map((tr) => {
          const t = tr.querySelectorAll("td");
          const sel = t[1].querySelector("select");
          return `${t[3].textContent.trim().padEnd(17)} | ${t[0].textContent.trim().slice(0, 55).padEnd(55)} → ${sel?.selectedOptions[0]?.textContent ?? ""}`;
        }),
      );
      if (c.file === "FS-363.pdf") console.log(names.map((l) => "    " + l).join("\n"));
    }

    const check = (ok, msg) => {
      if (!ok) {
        problems.push(msg);
      }
    };
    check(n === c.rows, `liczba wierszy ${n} ≠ ${c.rows}`);
    check(no.trim() !== "", "pusty numer faktury");
    check(sup.trim() !== "", "pusty dostawca");
    check(external.length === 0, "requesty poza localhost: " + external.join(", "));
    if (problems.length) {
      failed = true;
      console.error(`✗ ${c.label}:\n  - ` + problems.join("\n  - "));
    } else log(`✓ ${c.label}`);
    await page.close();
  }
} catch (e) {
  failed = true;
  console.error("✗ e2e przerwany:", e?.message ?? e);
} finally {
  await browser?.close().catch(() => {});
  const hadDev = dev !== null;
  killDev();
  if (hadDev) {
    // test: po zakończeniu port musi być wolny
    let free = false;
    for (let i = 0; i < 25 && !free; i++) {
      free = await portFree(PORT);
      if (!free) await new Promise((r) => setTimeout(r, 200));
    }
    if (free) log(`port :${PORT} wolny po zakończeniu`);
    else {
      failed = true;
      console.error(`✗ port :${PORT} nadal zajęty po zakończeniu testu`);
    }
  }
}
if (failed) process.exit(1);
console.log("E2E PDF: OK");
