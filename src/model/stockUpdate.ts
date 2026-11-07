// Plik aktualizacji stanów Glofox: wynik spisu → lista „było / będzie" dla bookmarkletu
// zapisującego (src/bridge/glofox-apply.bookmarklet.js). Panel sam nie pisze do Glofoxa
// (brak tokenu, CORS) — przygotowuje plik, a zapis robi bookmarklet na app.glofox.com.
import type { Audit } from "./types";

export const STOCK_UPDATE_KIND = "glofox-stock-update";

export interface StockUpdateItem {
  productId: string;
  presentationId: string;
  name: string;
  /** Stan Glofox w chwili snapshotu — bookmarklet porówna go ze stanem NA ŻYWO. */
  was: number;
  /** Spis z natury = docelowy stan. */
  will: number;
}

export interface StockUpdateFile {
  kind: typeof STOCK_UPDATE_KIND;
  schemaVersion: 1;
  createdAt: string;
  branchId?: string;
  snapshotSource: string;
  items: StockUpdateItem[];
}

export interface StockUpdateSkipped {
  name: string;
  count: number | null;
  reason: string;
}

export interface StockUpdatePlan {
  file: StockUpdateFile;
  /** Pozycje, w których spis różni się od stanu Glofox (było ≠ będzie). */
  changed: StockUpdateItem[];
  /** Policzone, ale zgodne ze stanem Glofox — nic do zapisania. */
  unchanged: number;
  /** Niepoliczone nie trafiają tu (po prostu ich nie ruszamy) — tylko błędne wartości. */
  skipped: StockUpdateSkipped[];
}

export function buildStockUpdate(
  audit: Audit,
  opts: { branchId?: string; now?: string } = {},
): StockUpdatePlan {
  const items: StockUpdateItem[] = [];
  const skipped: StockUpdateSkipped[] = [];
  for (const l of audit.lines) {
    if (l.physicalCount === null) continue; // niepoliczone: nie ruszamy
    const c = l.physicalCount;
    if (!Number.isInteger(c) || c < 0) {
      skipped.push({
        name: l.productName,
        count: c,
        reason: "spis musi być liczbą całkowitą ≥ 0",
      });
      continue;
    }
    items.push({
      productId: l.productId,
      presentationId: l.presentationId,
      name: l.productName,
      was: l.systemStock,
      will: c,
    });
  }
  return {
    file: {
      kind: STOCK_UPDATE_KIND,
      schemaVersion: 1,
      createdAt: opts.now ?? new Date().toISOString(),
      branchId: opts.branchId,
      snapshotSource: audit.snapshotSource,
      items,
    },
    changed: items.filter((i) => i.was !== i.will),
    unchanged: items.filter((i) => i.was === i.will).length,
    skipped,
  };
}
