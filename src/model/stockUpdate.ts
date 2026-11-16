// Plik aktualizacji stanów Glofox: wynik spisu → lista „było / będzie" dla bookmarkletu
// zapisującego (src/bridge/glofox-apply.bookmarklet.js). Panel sam nie pisze do Glofoxa
// (brak tokenu, CORS) — przygotowuje plik, a zapis robi bookmarklet na app.glofox.com.
import type { Audit, Product } from "./types";

export const STOCK_UPDATE_KIND = "glofox-stock-update";

export interface StockUpdateItem {
  productId: string;
  presentationId: string;
  name: string;
  /** Stan Glofox w chwili snapshotu — bookmarklet porówna go ze stanem NA ŻYWO. */
  was: number;
  /** Spis z natury = docelowy stan (przy `delta` — tylko podgląd: było + delta). */
  will: number;
  /**
   * Tryb dostawy: PRZYROST do dodania do stanu NA ŻYWO. Bookmarklet liczy wtedy
   * będzie = stan_teraz + delta (odporne na sprzedaż między snapshotem a zapisem)
   * i ignoruje `will`.
   */
  delta?: number;
}

export interface StockUpdateFile {
  kind: typeof STOCK_UPDATE_KIND;
  /** 1 = wynik spisu (będzie absolutne); 2 = dodaje `delta` i `batchId` (dostawy). */
  schemaVersion: 1 | 2;
  /** Identyfikator partii zapisu — bookmarklet nie zapisze drugi raz tego samego (delta by się podwoiła). */
  batchId?: string;
  /** Faktura, z której pochodzi dostawa (bookmarklet może ostrzec o produkt+delta). */
  invoiceNo?: string;
  supplier?: string;
  createdAt: string;
  branchId?: string;
  snapshotSource: string;
  items: StockUpdateItem[];
  /** Nowe produkty do założenia w Glofoxie (schemaVersion 2): upsert bez `_id` + VAT. */
  newProducts?: NewProductItem[];
}

export type VatRate = 5 | 8 | 23;

export interface NewProductItem {
  /** Pełna nazwa w konwencji Glofoxa: `EAN NAZWA` (EAN tylko gdy jest). */
  name: string;
  ean?: string;
  /** Cena sprzedaży brutto (retail_price) — wpisuje człowiek. */
  price: number;
  stock: number;
  vatRate: VatRate;
  /** Produkt, z którego bookmarklet skopiuje obiekt (kategorie itd.); gdy brak, dobierze sam. */
  neighborProductId?: string;
}

export function validateNewProduct(p: NewProductItem): string[] {
  const e: string[] = [];
  if (!p.name || !p.name.trim()) e.push("brak nazwy");
  if (!(typeof p.price === "number" && p.price > 0)) e.push("cena sprzedaży musi być > 0");
  if (![5, 8, 23].includes(p.vatRate as number)) e.push("stawka VAT musi być 5, 8 albo 23");
  if (!Number.isInteger(p.stock) || p.stock < 0) e.push("stan musi być liczbą całkowitą ≥ 0");
  if (p.ean !== undefined && !/^\d{8,14}$/.test(p.ean)) e.push("EAN musi mieć 8–14 cyfr");
  return e;
}

/** Dokleja poprawne nowe produkty do pliku; niepoprawne zwraca z listą błędów (nie trafiają do pliku). */
export function withNewProducts(
  file: StockUpdateFile,
  products: NewProductItem[],
): { file: StockUpdateFile; rejected: { product: NewProductItem; errors: string[] }[] } {
  const good: NewProductItem[] = [];
  const rejected: { product: NewProductItem; errors: string[] }[] = [];
  for (const p of products) {
    const errors = validateNewProduct(p);
    if (errors.length) rejected.push({ product: p, errors });
    else good.push(p);
  }
  return {
    file: { ...file, schemaVersion: 2, newProducts: [...(file.newProducts ?? []), ...good] },
    rejected,
  };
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

export interface DeliveryInput {
  productId: string;
  presentationId: string;
  qty: number;
}

/**
 * Dostawa → plik aktualizacji z PRZYROSTEM. Wiele wpisów tego samego wariantu
 * (np. dwa wiersze faktury z tym samym EAN) sumuje się w jedną pozycję.
 * `was` to stan ze snapshotu (tylko do podglądu); zapis liczy się od stanu na żywo.
 */
export function buildDeliveryUpdate(
  deliveries: DeliveryInput[],
  catalog: Product[],
  opts: {
    branchId?: string;
    now?: string;
    batchId?: string;
    snapshotSource?: string;
    invoiceNo?: string;
    supplier?: string;
  } = {},
): StockUpdatePlan {
  const now = opts.now ?? new Date().toISOString();
  const skipped: StockUpdateSkipped[] = [];
  const sums = new Map<string, { d: DeliveryInput; qty: number }>();
  for (const d of deliveries) {
    // Każdy wpis oceniamy osobno: ujemna + dodatnia nie mogą się „wyzerować" do poprawnej sumy.
    if (!Number.isInteger(d.qty) || d.qty <= 0) {
      const name = catalog.find((x) => x.productId === d.productId)?.name ?? d.productId;
      skipped.push({ name, count: d.qty, reason: "dostawa musi być liczbą całkowitą > 0" });
      continue;
    }
    const key = `${d.productId}::${d.presentationId}`;
    const cur = sums.get(key);
    sums.set(key, { d, qty: (cur ? cur.qty : 0) + d.qty });
  }
  const items: StockUpdateItem[] = [];
  for (const { d, qty } of sums.values()) {
    const p = catalog.find((x) => x.productId === d.productId);
    const pres = p?.presentations.find((x) => x.presentationId === d.presentationId);
    if (!p || !pres) {
      skipped.push({ name: d.productId, count: qty, reason: "produktu nie ma w katalogu (snapshot)" });
      continue;
    }
    items.push({
      productId: p.productId,
      presentationId: pres.presentationId,
      name: p.name,
      was: pres.stock,
      will: pres.stock + qty,
      delta: qty,
    });
  }
  return {
    file: {
      kind: STOCK_UPDATE_KIND,
      schemaVersion: 2,
      batchId: opts.batchId ?? `dostawa-${now}`,
      ...(opts.invoiceNo ? { invoiceNo: opts.invoiceNo } : {}),
      ...(opts.supplier ? { supplier: opts.supplier } : {}),
      createdAt: now,
      branchId: opts.branchId,
      snapshotSource: opts.snapshotSource ?? "",
      items,
    },
    changed: items,
    unchanged: 0,
    skipped,
  };
}
