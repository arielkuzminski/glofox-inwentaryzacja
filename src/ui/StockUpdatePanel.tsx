import { useMemo } from "react";
import type { Audit } from "../model/types";
import { buildStockUpdate } from "../model/stockUpdate";
import { downloadBlob } from "../storage/file";

const sign = (n: number) => (n > 0 ? `+${n}` : String(n));

/**
 * „Aktualizuj stan Glofox" — krok 1: podsumowanie było/będzie dla policzonych pozycji
 * i plik dla bookmarkletu zapisującego. Samego zapisu panel nie robi (brak tokenu Glofox);
 * ostateczne TAK jest w bookmarkletcie, który pokazuje stany NA ŻYWO.
 */
export function StockUpdatePanel({ audit }: { audit: Audit }) {
  const plan = useMemo(() => buildStockUpdate(audit), [audit]);
  const { changed, unchanged, skipped } = plan;

  function download() {
    const day = plan.file.createdAt.slice(0, 10);
    downloadBlob(
      `glofox-aktualizacja-stanow-${day}.json`,
      new Blob([JSON.stringify(plan.file, null, 2)], { type: "application/json" }),
    );
  }

  return (
    <div style={{ marginTop: 12 }}>
      <h3 style={{ margin: "0 0 6px" }}>Aktualizacja stanu w Glofox</h3>
      <p className="muted" style={{ marginTop: 0 }}>
        Do zmiany: <strong>{changed.length}</strong>
        {unchanged > 0 && <> · bez zmiany (spis = Glofox): {unchanged}</>} · niepoliczone nie
        są ruszane. „Było” to stan ze snapshotu — bookmarklet pokaże stan z Glofoxa{" "}
        <em>na żywo</em> i zapisze dopiero po Twoim TAK.
      </p>
      {skipped.length > 0 && (
        <p className="warn">
          Pominięto błędne wartości spisu: {skipped.map((s) => `${s.name} (${s.count})`).join("; ")}.
        </p>
      )}
      {changed.length === 0 ? (
        <p className="empty">Brak różnic między spisem a stanem Glofox.</p>
      ) : (
        <div style={{ maxHeight: 360, overflow: "auto" }}>
          <table>
            <thead>
              <tr>
                <th>Produkt</th>
                <th className="num">Było</th>
                <th className="num">Będzie</th>
                <th className="num">Różnica</th>
              </tr>
            </thead>
            <tbody>
              {changed.map((i) => (
                <tr key={i.productId + ":" + i.presentationId}>
                  <td>{i.name}</td>
                  <td className="num muted">{i.was}</td>
                  <td className="num">
                    <strong>{i.will}</strong>
                  </td>
                  <td className="num" style={{ color: i.will > i.was ? "var(--ok)" : "var(--danger)", fontWeight: 600 }}>
                    {sign(i.will - i.was)}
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
          i wskaż pobrany plik (zakładka <em>Pobierz dane</em> → instalacja).
        </span>
      </div>
    </div>
  );
}
