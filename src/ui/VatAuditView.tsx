import { useMemo } from "react";
import type { Product } from "../model/types";
import { auditVat } from "../model/vatAudit";

/** Audyt VAT katalogu — tylko do odczytu, na danych z ostatniego snapshotu. */
export function VatAuditView({ catalog }: { catalog: Product[] }) {
  const r = useMemo(() => auditVat(catalog), [catalog]);
  const rates = Object.entries(r.withVat)
    .map(([rate, count]) => ({ rate: Number(rate), count }))
    .sort((a, b) => a.rate - b.rate);

  return (
    <div className="panel">
      <h2>Audyt VAT</h2>
      <p className="muted" style={{ fontSize: 12 }}>
        Tylko odczyt, na stawkach pobranych ze snapshotu (price-breakdown). Niczego nie
        zmienia w Glofoxie.
      </p>

      <h3>Rozkład stawek</h3>
      {rates.length === 0 ? (
        <p className="muted">Brak produktów z poznaną stawką.</p>
      ) : (
        <div>
          {rates.map((x) => (
            <span className="stat" key={x.rate}>
              <span className="v">{x.count}</span>
              <div className="l">VAT {x.rate}%</div>
            </span>
          ))}
        </div>
      )}

      <h3>
        Produkty bez VAT <span className="pill">{r.withoutVat.length}</span>
      </h3>
      {r.withoutVat.length === 0 ? (
        <p className="ok">Brak produktów bez VAT.</p>
      ) : (
        <table>
          <thead>
            <tr>
              <th>Produkt</th>
            </tr>
          </thead>
          <tbody>
            {r.withoutVat.map((i) => (
              <tr key={i.productId}>
                <td>{i.name}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {r.unknown.length > 0 && (
        <p>
          <span className="pill warn">brak danych o VAT: {r.unknown.length}</span>{" "}
          — pobierz świeży snapshot (bookmarklet „Pobierz dane”), żeby je uzupełnić.
        </p>
      )}
      {r.stale.length > 0 && (
        <p>
          <span className="pill warn">stawka z wcześniejszego snapshotu (vatStale): {r.stale.length}</span>{" "}
          — ostatni snapshot nie miał dla nich danych o VAT; pobierz świeży, żeby je potwierdzić.
        </p>
      )}
      {r.exceptions.length > 0 && (
        <p className="muted" style={{ fontSize: 12 }}>
          Wyjątki bez VAT (kaucje), pominięte w audycie: {r.exceptions.length}.
        </p>
      )}
    </div>
  );
}
