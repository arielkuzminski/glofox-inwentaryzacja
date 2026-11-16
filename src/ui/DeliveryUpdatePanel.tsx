import { useMemo, useState } from "react";
import type { Product } from "../model/types";
import { buildDeliveryUpdate, withNewProducts, type DeliveryInput, type NewProductItem } from "../model/stockUpdate";
import { downloadBlob } from "../storage/file";

/**
 * „Aktualizacja stanu w Glofox" po zapisie dostaw: było / dostawa / będzie i plik dla
 * bookmarkletu „Glofox ← stany". Bookmarklet liczy będzie = stan NA ŻYWO + dostawa i pilnuje
 * batchId (drugi zapis tej samej partii wymaga potwierdzenia).
 */
export function DeliveryUpdatePanel({
  deliveries,
  catalog,
  branchId,
  label,
  supplier,
  batchId,
  newProducts = [],
}: {
  deliveries: DeliveryInput[];
  catalog: Product[];
  branchId?: string;
  /** np. numer faktury — trafia do batchId i nazwy pliku. */
  label?: string;
  supplier?: string;
  /** Deterministyczny id partii (invoiceBatchId); bez niego — z czasem (zapis ręczny). */
  batchId?: string;
  /** Nowe produkty do założenia w Glofoxie — jeden plik i batchId razem z dostawami. */
  newProducts?: NewProductItem[];
}) {
  const [now] = useState(() => new Date().toISOString());
  const plan = useMemo(() => {
    const base = buildDeliveryUpdate(deliveries, catalog, {
      branchId,
      now,
      invoiceNo: label || undefined,
      supplier: supplier || undefined,
      batchId: batchId ?? `dostawa-${label ? label.replace(/\s+/g, "_") + "-" : ""}${now}`,
    });
    if (newProducts.length === 0) return { ...base, rejected: [] as { product: NewProductItem; errors: string[] }[] };
    const { file, rejected } = withNewProducts(base.file, newProducts);
    return { ...base, file, rejected };
  }, [deliveries, catalog, branchId, label, supplier, batchId, now, newProducts]);
  const { changed, skipped } = plan;
  const created = plan.file.newProducts ?? [];
  const fileCount = changed.length + created.length;

  function download() {
    downloadBlob(
      `glofox-aktualizacja-dostawa-${now.slice(0, 10)}.json`,
      new Blob([JSON.stringify(plan.file, null, 2)], { type: "application/json" }),
    );
  }

  return (
    <div className="panel" data-testid="delivery-update-panel">
      <h2>Aktualizacja stanu w Glofox po dostawie</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        „Było” to stan ze snapshotu — bookmarklet pokaże stan z Glofoxa <em>na żywo</em>, doda
        dostawę i zapisze dopiero po Twoim TAK. Ten sam plik zapisany drugi raz wymaga osobnego
        potwierdzenia (dostawa by się podwoiła).
      </p>
      {skipped.length > 0 && (
        <p className="warn">
          Pominięto: {skipped.map((s) => `${s.name} (${s.count}: ${s.reason})`).join("; ")}.
        </p>
      )}
      {plan.rejected.length > 0 && (
        <p className="warn">
          Nowe produkty odrzucone: {plan.rejected.map((r) => `${r.product.name} (${r.errors.join(", ")})`).join("; ")}.
        </p>
      )}
      {changed.length === 0 ? (
        <p className="empty">Brak pozycji z dostawą do zapisania w Glofoxie.</p>
      ) : (
        <div style={{ maxHeight: 360, overflow: "auto" }}>
          <table>
            <thead>
              <tr>
                <th>Produkt</th>
                <th className="num">Było</th>
                <th className="num">Dostawa</th>
                <th className="num">Będzie</th>
              </tr>
            </thead>
            <tbody>
              {changed.map((i) => (
                <tr key={i.productId + ":" + i.presentationId}>
                  <td>{i.name}</td>
                  <td className="num muted">{i.was}</td>
                  <td className="num" style={{ color: "var(--ok)", fontWeight: 600 }}>
                    +{i.delta}
                  </td>
                  <td className="num">
                    <strong>{i.will}</strong>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {created.length > 0 && (
        <>
          <h3 style={{ margin: "14px 0 6px" }}>Nowe produkty (zostaną założone w Glofoxie)</h3>
          <table data-testid="new-products-table">
            <thead>
              <tr>
                <th>Nazwa</th>
                <th className="num">Cena</th>
                <th className="num">VAT</th>
                <th className="num">Stan początkowy</th>
              </tr>
            </thead>
            <tbody>
              {created.map((p) => (
                <tr key={p.name}>
                  <td>{p.name}</td>
                  <td className="num">{p.price.toFixed(2)} zł</td>
                  <td className="num">{p.vatRate}%</td>
                  <td className="num">{p.stock}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="muted">
            Nowe produkty nie trafiają do ledgera dostaw — nie ma ich jeszcze w katalogu. Po założeniu w Glofoxie
            odśwież snapshot, a stan wejdzie do ledgera zwykłą drogą.
          </p>
        </>
      )}
      <div className="row" style={{ marginTop: 10, alignItems: "center" }}>
        <button onClick={download} disabled={fileCount === 0}>
          Pobierz plik aktualizacji ({fileCount})
        </button>
        <span className="muted" style={{ fontSize: 13 }}>
          Dalej: na karcie <code>app.glofox.com</code> kliknij zakładkę <strong>„Glofox ← stany”</strong>{" "}
          i wskaż pobrany plik.
        </span>
      </div>
    </div>
  );
}
