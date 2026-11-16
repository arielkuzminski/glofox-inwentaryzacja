import { useMemo, useState } from "react";
import type { Product } from "../model/types";
import { buildDeliveryUpdate, type DeliveryInput } from "../model/stockUpdate";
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
}: {
  deliveries: DeliveryInput[];
  catalog: Product[];
  branchId?: string;
  /** np. numer faktury — trafia do batchId i nazwy pliku. */
  label?: string;
}) {
  const [now] = useState(() => new Date().toISOString());
  const plan = useMemo(
    () =>
      buildDeliveryUpdate(deliveries, catalog, {
        branchId,
        now,
        batchId: `dostawa-${label ? label.replace(/\s+/g, "_") + "-" : ""}${now}`,
      }),
    [deliveries, catalog, branchId, label, now],
  );
  const { changed, skipped } = plan;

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
      {changed.length === 0 ? (
        <p className="empty">Brak pozycji do zapisania w Glofoxie.</p>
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
      <div className="row" style={{ marginTop: 10, alignItems: "center" }}>
        <button onClick={download} disabled={changed.length === 0}>
          Pobierz plik aktualizacji ({changed.length})
        </button>
        <span className="muted" style={{ fontSize: 13 }}>
          Dalej: na karcie <code>app.glofox.com</code> kliknij zakładkę <strong>„Glofox ← stany”</strong>{" "}
          i wskaż pobrany plik.
        </span>
      </div>
    </div>
  );
}
