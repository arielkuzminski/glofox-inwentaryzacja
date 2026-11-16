// Raport kontrolny na PRAWDZIWYM snapshocie z real_data/ (pomijany, gdy brak pliku —
// real_data/ jest w .gitignore).
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import type { Product } from "../types";
import { checkCatalog } from "../catalogCheck";

const SNAP_PATH = resolve(process.cwd(), "real_data/glofox-snapshot-2026-06-30.json");
const d = existsSync(SNAP_PATH) ? describe : describe.skip;

d("checkCatalog na real_data (snapshot 2026-06-30)", () => {
  // Wczytanie wewnątrz it(): describe.skip i tak wykonuje ciało bloku.
  const run = () => {
    const snap = JSON.parse(readFileSync(SNAP_PATH, "utf8")) as { products: Product[] };
    return checkCatalog(snap.products);
  };

  it("wyłapuje sierotę LLNUTRITION i literówkę ALLNUTRION, ale nie markę ALLNUTRITION", () => {
    const sierotyPrefiksy = run()
      .suspicious.filter((s) => /sierot/i.test(s.issue))
      .map((s) => s.name.replace(/^\d+\s+/, "").split(/\s+/)[0]);
    expect(sierotyPrefiksy).toContain("LLNUTRITION");
    expect(sierotyPrefiksy).toContain("ALLNUTRION");
    expect(sierotyPrefiksy).not.toContain("ALLNUTRITION");
  });

  it("para CRAZE SHOT LEMON-GRAPE z i bez [k] to informacja, nie błąd", () => {
    const hit = run().duplicates.find((x) => x.items.some((i) => /CRAZE SHOT.*LEMON-GRAPE/.test(i.name)));
    expect(hit?.severity).toBe("info");
  });

  it("wykrywa rozbieżność konwencji EAN na początku/końcu", () => {
    expect(run().conventions.length).toBeGreaterThan(0);
  });
});
