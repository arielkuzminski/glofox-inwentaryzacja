/*
 * Smoke test end-to-end w prawdziwej przeglądarce: przechodzi tygodniową ścieżkę
 * menadżera klubu i sprawdza, że plik dla sieci wychodzi z aplikacji poprawny.
 *
 * UŻYCIE:
 *   npm run dev          # w osobnym terminalu (panel na :5173)
 *   npm run e2e
 *
 * Ścieżki:
 *   1) tydzień menadżera na prawdziwym snapshocie z real_data/ (pomijana, gdy pliku brak),
 *   2) dostawa z faktury (CSV EAN;nazwa;ilość) na snapshocie testowym z src/fixtures:
 *      import → tabela dopasowań → zapis dostawy → panel „Było/Dostawa/Będzie” → plik
 *      aktualizacji dla bookmarkletu „Glofox ← stany”.
 *
 * Zmienne: BASE_URL (domyślnie http://localhost:5173), OUT (katalog na pobrany plik).
 *
 * UWAGA: `chromium.launch()` bez executablePath odpala `chrome-headless-shell`,
 * który w WSL nie startuje mimo kompletu bibliotek — dlatego szukamy pełnej binarki
 * (katalog `chrome-linux64`, nie `chrome-linux`). Wymagane pakiety systemowe:
 * `sudo apt install -y libnspr4 libnss3 libasound2`.
 */
import { chromium } from "playwright";
import { strict as assert } from "node:assert";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const BASE_URL = process.env.BASE_URL ?? "http://localhost:5173";
const OUT = process.env.OUT ?? tmpdir();
const SNAP = resolve(ROOT, "real_data/glofox-snapshot-2026-06-30.json");
const SAMPLE_SNAP = resolve(ROOT, "src/fixtures/sample-snapshot.json");

const log = (...a) => console.log("•", ...a);

/** Pełny chromium z cache Playwrighta; null → domyślna binarka (może być shell). */
function findChromium() {
  const base = process.env.PLAYWRIGHT_BROWSERS_PATH ?? resolve(homedir(), ".cache/ms-playwright");
  if (!existsSync(base)) return null;
  const dir = readdirSync(base)
    .filter((d) => /^chromium-\d+$/.test(d))
    .sort()
    .pop();
  if (!dir) return null;
  const bin = resolve(base, dir, "chrome-linux64/chrome");
  return existsSync(bin) ? bin : null;
}


const executablePath = findChromium() ?? undefined;
const browser = await chromium.launch(executablePath ? { executablePath } : {});
const page = await browser.newPage({ acceptDownloads: true });
page.on("pageerror", (e) => {
  console.error("!! błąd na stronie:", e.message);
  process.exitCode = 1;
});

try {
 if (!existsSync(SNAP)) {
  log(`brak ${SNAP} — pomijam ścieżkę tygodnia (realne dane)`);
 } else {
  await page.goto(BASE_URL, { waitUntil: "networkidle" });

  // 1) Ustawienia klubu — nazwa trafia do nagłówka pliku dla sieci.
  await page.getByRole("button", { name: "Ustawienia" }).click();
  await page.getByPlaceholder("np. XFG Lębork").fill("XFG Lębork");
  log("nazwa klubu ustawiona");

  // 2) Import realnego snapshotu.
  await page.setInputFiles('input[type="file"]', SNAP);
  const imported = (await page.locator("p.ok").first().textContent())?.trim();
  assert.match(imported ?? "", /Zaimportowano snapshot/, "import snapshotu nie powiódł się");
  log(imported);

  // 3) Spis: policz pozycję i dopisz uwagę.
  await page.getByRole("button", { name: "Spis (audyt)" }).click();
  await page.getByPlaceholder("zeskanuj kod albo wpisz: woda 0.75").fill("woda kropla 0.75");
  const row = page.locator("tbody tr").first();
  await row.locator('input[type="number"]').fill("30");
  await row.locator('input[placeholder="uwaga…"]').fill("kontrola e2e");
  await row.locator('input[placeholder="uwaga…"]').blur();
  await page.waitForTimeout(300);
  assert.equal(await row.locator("td").nth(4).textContent(), "8", "manko ≠ 38 − 30");
  log("spis: stan 38, policzone 30 → manko 8");

  // 4) Krótka data ważności.
  await page.getByRole("button", { name: "Daty ważności" }).click();
  await page.getByPlaceholder("np. baton albo 5900617013064").fill("woda kropla 0.75");
  // exact: true — inaczej dopasuje się nagłówkowe „Wybierz folder danych"
  // (Playwright szuka nazwy roli FRAGMENTEM).
  await page.getByRole("button", { name: "Wybierz", exact: true }).first().click();
  await page.locator("#exp-date").fill("2026-07-05");
  await page.locator("#exp-qty").fill("3");
  await page.getByRole("button", { name: "Dodaj partię" }).click();
  await page.waitForTimeout(300);
  assert.match(
    (await page.locator(".stat").first().textContent()) ?? "",
    /1\s*partii do pilnowania/,
    "partia z krótką datą nie doszła",
  );
  log("data ważności dodana");

  // 5) Zamówienia — bez ustawionych minimów nic nie rekomendujemy.
  await page.getByRole("button", { name: "Zamówienia" }).click();
  await page.waitForTimeout(300);
  log("zamówienia:", (await page.locator(".stat").first().textContent())?.replace(/\s+/g, " "));

  // 6) F5 — spis musi przeżyć odświeżenie (autosave).
  await page.reload({ waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Spis (audyt)" }).click();
  await page.getByPlaceholder("zeskanuj kod albo wpisz: woda 0.75").fill("woda kropla 0.75");
  await page.waitForTimeout(300);
  assert.equal(
    await page.locator("tbody tr").first().locator("td").nth(4).textContent(),
    "8",
    "spis nie przeżył odświeżenia strony",
  );
  log("po F5 spis na miejscu");

  // 7) Roundtrip scalania: eksport kopii JSON i ponowny import tego samego pliku
  //    ma być bezstratny i idempotentny (+0 zdarzeń, spis nietknięty).
  const [copy] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Eksportuj kopię (JSON)" }).click(),
  ]);
  const copyPath = resolve(OUT, copy.suggestedFilename());
  await copy.saveAs(copyPath);
  await page.setInputFiles('input[type="file"]', copyPath);
  const mergeMsg = (await page.locator("p.ok").first().textContent())?.trim() ?? "";
  assert.match(mergeMsg, /^Scalono plik/, `spodziewano się komunikatu o scaleniu, było: ${mergeMsg}`);
  assert.match(mergeMsg, /\+0 zdarzeń/, `ponowny import nie może nic dokładać: ${mergeMsg}`);
  await page.getByRole("button", { name: "Spis (audyt)" }).click();
  await page.getByPlaceholder("zeskanuj kod albo wpisz: woda 0.75").fill("woda kropla 0.75");
  await page.waitForTimeout(300);
  assert.equal(
    await page.locator("tbody tr").first().locator("td").nth(4).textContent(),
    "8",
    "scalanie zgubiło spis",
  );
  log("scalanie: ponowny import tego samego pliku niczego nie zmienił");

  // 8) Eksport dla sieci + weryfikacja zawartości pobranego pliku.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Wzór sieci (XLSX)" }).click(),
  ]);
  const path = resolve(OUT, download.suggestedFilename());
  await download.saveAs(path);
  const sheet = await readSheet(await download.createReadStream());
  assert.match(sheet, /XFG Lębork/, "brak nazwy klubu w B2");
  assert.match(sheet, /<f>D\d+-C\d+<\/f><v>-8<\/v>/, "brak formuły Różnicy z wynikiem -8");
  assert.match(sheet, /2026-07-05/, "brak daty ważności w kolumnie F");
  assert.match(sheet, /kontrola e2e/, "brak uwagi w kolumnie H");
  log("pobrano i zweryfikowano:", download.suggestedFilename());
 }

  await deliveryFlow();

  console.log("\n✓ E2E przeszedł");
} finally {
  await browser.close();
}

/**
 * Ścieżka dostawy z faktury (CSV) na świeżym kontekście przeglądarki (pusty stan),
 * snapshot testowy: „Woda Kropla Beskidu 0.75L [k]" ma stan 39.
 */
async function deliveryFlow() {
  const ctx = await browser.newContext({ acceptDownloads: true });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => {
    console.error("!! błąd na stronie (dostawa):", e.message);
    process.exitCode = 1;
  });
  try {
    await p.goto(BASE_URL, { waitUntil: "networkidle" });
    await p.setInputFiles('input[type="file"]', SAMPLE_SNAP);
    const ok = (await p.locator("p.ok").first().textContent())?.trim();
    assert.match(ok ?? "", /Zaimportowano snapshot/, "import snapshotu testowego nie powiódł się");

    await p.getByRole("button", { name: "Dostawy" }).click();
    await p.getByLabel("Pozycje faktury").fill(
      "5000112679540;Woda Kropla Beskidu 0.75L [k];6\n;Zupełnie Nowy Produkt Testowy;2",
    );
    await p.getByRole("button", { name: "Wczytaj pozycje" }).click();

    const rows = p.getByTestId("import-row");
    assert.equal(await rows.count(), 2, "tabela dopasowań powinna mieć 2 wiersze");
    assert.match((await rows.nth(0).textContent()) ?? "", /dopasowano/, "wiersz z EAN-em powinien być dopasowany");
    assert.doesNotMatch(
      (await rows.nth(1).textContent()) ?? "",
      /dopasowano/,
      "nieznany produkt nie może być „dopasowano”",
    );
    log("dostawa: tabela — 1 dopasowany, 1 nieznany");

    // Nowy produkt z faktury: status „nowy produkt” + cena i VAT → „gotowy do założenia”.
    const nowy = rows.nth(1).getByRole("button", { name: "nowy", exact: true });
    if (await nowy.count()) await nowy.click();
    const form = p.getByTestId("new-product-form");
    await form.waitFor();
    await p.getByLabel("Cena sprzedaży 2").fill("4.50");
    await p.getByLabel("Stawka VAT 2").selectOption("23");
    assert.match((await form.textContent()) ?? "", /gotowy do założenia/, "nowy produkt powinien być gotowy");
    log("dostawa: nowy produkt — cena 4,50 zł, VAT 23%");

    await p.getByLabel("Numer faktury").fill("TEST-A1");
    await p.getByRole("button", { name: /^Zapisz dostawę \(1 poz\., 6 szt, nowych: 1\)/ }).click();
    const panel = p.getByTestId("delivery-update-panel");
    await panel.waitFor();
    const txt = ((await panel.textContent()) ?? "").replace(/\s+/g, " ");
    assert.match(txt, /Woda Kropla Beskidu 0\.75L \[k\]/, "panel aktualizacji bez produktu");
    assert.match(txt, /39\s*\+6\s*45/, `panel powinien pokazać Było 39 → +6 → Będzie 45, było: ${txt}`);
    log("dostawa: panel aktualizacji pokazuje 39 → +6 → 45");
    const nowe = ((await p.getByTestId("new-products-table").textContent()) ?? "").replace(/\s+/g, " ");
    assert.match(nowe, /Zupełnie Nowy Produkt Testowy.*4\.50 zł.*23%.*2/, `tabela nowych produktów: ${nowe}`);

    const [file] = await Promise.all([
      p.waitForEvent("download"),
      panel.getByRole("button", { name: /Pobierz plik aktualizacji/ }).click(),
    ]);
    const path = resolve(OUT, file.suggestedFilename());
    await file.saveAs(path);
    const plan = JSON.parse(readFileSync(path, "utf8"));
    assert.equal(plan.kind, "glofox-stock-update");
    assert.equal(plan.schemaVersion, 2);
    assert.equal(plan.items.length, 1);
    assert.equal(plan.items[0].delta, 6, "plik aktualizacji: delta ≠ 6");
    assert.ok(plan.batchId, "plik aktualizacji bez batchId (ochrona przed podwójnym zapisem)");
    assert.equal(plan.newProducts?.length, 1, "plik aktualizacji powinien mieć 1 nowy produkt");
    assert.deepEqual(
      [plan.newProducts[0].price, plan.newProducts[0].vatRate, plan.newProducts[0].stock],
      [4.5, 23, 2],
      "nowy produkt w pliku: cena/VAT/stan",
    );
    log("dostawa: plik aktualizacji ma delta=6 i batchId:", file.suggestedFilename());

    // Historia dostaw odtwarza plik aktualizacji z ledgera (to samo batchId co oryginał).
    const [again] = await Promise.all([
      p.waitForEvent("download"),
      p.getByRole("button", { name: /dla faktury TEST-A1, zapis z/ }).click(),
    ]);
    const againPath = resolve(OUT, "odtworzony-" + again.suggestedFilename());
    await again.saveAs(againPath);
    const replay = JSON.parse(readFileSync(againPath, "utf8"));
    assert.equal(replay.batchId, plan.batchId, "odtworzony plik musi mieć to samo batchId");
    log("dostawa: plik odtworzony z historii ma to samo batchId");

    // Ta sama faktura drugi raz: ostrzeżenie i zablokowany zapis do świadomego potwierdzenia.
    await p.getByLabel("Pozycje faktury").fill("5000112679540;Woda Kropla Beskidu 0.75L [k];1");
    await p.getByRole("button", { name: "Wczytaj pozycje" }).click();
    await p.getByLabel("Numer faktury").fill("TEST-A1");
    await p.getByTestId("duplicate-invoice").waitFor();
    const zapisz = p.getByRole("button", { name: /^Zapisz dostawę/ });
    assert.equal(await zapisz.isDisabled(), true, "zapis tej samej faktury musi być zablokowany");
    await p.getByLabel("Wpisz drugi raz tę fakturę").check();
    assert.equal(await zapisz.isDisabled(), false, "po potwierdzeniu zapis ma być możliwy");
    log("dostawa: ta sama faktura drugi raz — blokada i odblokowanie checkboxem");

    // Drugi zapis tej samej faktury = NOWE batchId i osobny przycisk w historii
    // (ta sama treść zapisu dałaby „#2”, inna treść — inny skrót).
    await zapisz.click();
    const przyciski = p.getByRole("button", { name: /^Pobierz plik aktualizacji dla faktury TEST-A1/ });
    assert.equal(await przyciski.count(), 2, "każdy zapis ma mieć własny przycisk pliku w historii");
    const ids = new Set();
    for (let i = 0; i < 2; i++) {
      const [d] = await Promise.all([p.waitForEvent("download"), przyciski.nth(i).click()]);
      const dp = resolve(OUT, `zapis${i}-` + d.suggestedFilename());
      await d.saveAs(dp);
      ids.add(JSON.parse(readFileSync(dp, "utf8")).batchId);
    }
    assert.equal(ids.size, 2, "dwa zapisy muszą mieć różne batchId");
    assert.ok(ids.has(plan.batchId), "pierwszy zapis zachowuje swoje batchId");
    log("dostawa: drugi zapis tej samej faktury ma własne batchId i własny przycisk");
  } finally {
    await ctx.close();
  }
}

/** Wyciąga sheet1.xml z pobranego .xlsx (wpisy zapisujemy metodą „stored"). */
function readSheet(stream) {
  return new Promise((res, rej) => {
    const chunks = [];
    stream.on("data", (c) => chunks.push(c));
    stream.on("error", rej);
    stream.on("end", () => {
      const buf = Buffer.concat(chunks);
      const start = buf.indexOf("<worksheet");
      const end = buf.indexOf("</worksheet>") + "</worksheet>".length;
      if (start < 0 || end < start) rej(new Error("nie znaleziono arkusza w pliku"));
      else res(buf.subarray(start, end).toString("utf8"));
    });
  });
}
