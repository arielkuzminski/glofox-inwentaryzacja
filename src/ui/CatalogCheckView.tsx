import { useMemo } from "react";
import type { Product } from "../model/types";
import { checkCatalog } from "../model/catalogCheck";

/** Raport kontrolny katalogu — tylko do odczytu, nic nie jest zmieniane w Glofoxie. */
export function CatalogCheckView({ catalog }: { catalog: Product[] }) {
  const r = useMemo(() => checkCatalog(catalog), [catalog]);
  const errors = r.duplicates.filter((d) => d.severity === "error").length;
  const empty =
    r.duplicates.length === 0 && r.conventions.length === 0 && r.suspicious.length === 0;

  return (
    <div className="panel">
      <h2>Katalog — kontrola</h2>
      <p className="muted" style={{ fontSize: 12 }}>
        Raport tylko do odczytu: niczego nie poprawia w Glofoxie, wskazuje, co warto
        przejrzeć ręcznie. Sprawdzono {catalog.length} produktów.
      </p>
      {empty ? (
        <p className="ok">Brak uwag — katalog wygląda spójnie.</p>
      ) : (
        <>
          <h3>
            Duplikaty <span className="pill">{r.duplicates.length}</span>
            {errors > 0 && <span className="pill warn"> do sprawdzenia: {errors}</span>}
          </h3>
          {r.duplicates.length === 0 ? (
            <p className="muted">Brak duplikatów.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Rodzaj</th>
                  <th>Produkty</th>
                  <th>Uwaga</th>
                </tr>
              </thead>
              <tbody>
                {r.duplicates.map((d, i) => (
                  <tr key={i}>
                    <td>
                      <span className={`pill ${d.severity === "error" ? "warn" : "muted"}`}>
                        {d.kind === "ean" ? "EAN" : "Nazwa"} ·{" "}
                        {d.severity === "error" ? "błąd" : "informacja"}
                      </span>
                    </td>
                    <td>
                      {d.items.map((it) => (
                        <div key={it.productId}>{it.name}</div>
                      ))}
                    </td>
                    <td>{d.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <h3>
            Konwencje nazw <span className="pill">{r.conventions.length}</span>
          </h3>
          {r.conventions.length === 0 ? (
            <p className="muted">Wszystkie nazwy w jednej konwencji.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Produkt</th>
                  <th>Uwaga</th>
                </tr>
              </thead>
              <tbody>
                {r.conventions.map((c) => (
                  <tr key={c.productId}>
                    <td>{c.name}</td>
                    <td>{c.issue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          <h3>
            Podejrzane <span className="pill">{r.suspicious.length}</span>
          </h3>
          {r.suspicious.length === 0 ? (
            <p className="muted">Nic podejrzanego.</p>
          ) : (
            <table>
              <thead>
                <tr>
                  <th>Produkt</th>
                  <th>Uwaga</th>
                </tr>
              </thead>
              <tbody>
                {r.suspicious.map((s, i) => (
                  <tr key={`${s.productId}-${i}`}>
                    <td>{s.name}</td>
                    <td>{s.issue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}
