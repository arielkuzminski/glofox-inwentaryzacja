import { useMemo, useState } from "react";
import type { ReportState } from "../model/types";
import { recordDelivery } from "../model/ledger";
import {
  buildImportRows,
  chooseVariant,
  groupByVariant,
  markNew,
  markSkip,
  parseImportText,
  rowReady,
  setMultiplier,
  type ImportRow,
  type ImportStatus,
} from "../model/invoiceImport";
import type { DeliveryInput } from "../model/stockUpdate";
import { matchesQuery, variantRows } from "../state/store";
import { DeliveryUpdatePanel } from "./DeliveryUpdatePanel";

const STATUS_LABEL: Record<ImportStatus, string> = {
  matched: "dopasowano",
  ask: "do potwierdzenia",
  new: "nowy produkt",
  skip: "pominięty",
};

const keyOf = (productId: string, presentationId: string) => `${productId}::${presentationId}`;

/** Import faktury dostawy: wklejony tekst/CSV/JSON → tabela dopasowań → zapis DELIVERY do ledgera. */
export function InvoiceImport({
  report,
  update,
}: {
  report: ReportState;
  update: (fn: (r: ReportState) => ReportState) => void;
}) {
  const catalogRows = useMemo(() => variantRows(report), [report]);
  const [text, setText] = useState("");
  const [rows, setRows] = useState<ImportRow[]>([]);
  const [errors, setErrors] = useState<string[]>([]);
  const [invoiceNo, setInvoiceNo] = useState("");
  const [supplier, setSupplier] = useState("");
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [search, setSearch] = useState<Record<number, string>>({});
  const [saved, setSaved] = useState<{ deliveries: DeliveryInput[]; label: string } | null>(null);

  const nameOf = (k: string) => catalogRows.find((r) => keyOf(r.productId, r.presentationId) === k)?.productName ?? k;

  function load() {
    const parsed = parseImportText(text);
    setErrors(parsed.errors);
    setRows(buildImportRows(parsed.lines, report.catalog));
    setSearch({});
    setSaved(null);
    if (parsed.invoiceNo) setInvoiceNo(parsed.invoiceNo);
    if (parsed.supplier) setSupplier(parsed.supplier);
    if (parsed.issueDate) setDate(parsed.issueDate.slice(0, 10));
  }

  async function onFile(f: File | undefined) {
    if (f) setText(await f.text());
  }

  const patch = (id: number, fn: (r: ImportRow) => ImportRow) =>
    setRows((rs) => rs.map((r) => (r.id === id ? fn(r) : r)));

  function choose(row: ImportRow, k: string) {
    const v = catalogRows.find((r) => keyOf(r.productId, r.presentationId) === k);
    if (v) patch(row.id, (r) => chooseVariant(r, { productId: v.productId, presentationId: v.presentationId }));
  }

  // „przywróć": wiersz wraca do stanu z dopasowania automatycznego.
  const restore = (x: ImportRow): ImportRow => ({ ...buildImportRows([x.line], report.catalog)[0], id: x.id });

  const ready = rows.filter(rowReady);
  const total = ready.reduce((s, r) => s + r.qtyInUnits, 0);

  function save() {
    const at = new Date(date + "T12:00:00").toISOString();
    const note = invoiceNo.trim() || undefined;
    update((rep) =>
      ready.reduce(
        (acc, r) =>
          recordDelivery(acc, {
            productId: r.chosen!.productId,
            presentationId: r.chosen!.presentationId,
            qty: r.qtyInUnits,
            at,
            note,
            source: "invoice",
            invoiceNo: note,
            supplier: supplier.trim() || undefined,
          }),
        rep,
      ),
    );
    setSaved({ deliveries: groupByVariant(ready), label: invoiceNo.trim() });
    setRows([]);
    setText("");
  }

  return (
    <>
      <div className="panel">
        <h2>Import faktury dostawy</h2>
        {catalogRows.length === 0 ? (
          <p className="empty">Najpierw zaimportuj snapshot — bez katalogu nie ma do czego dopasować.</p>
        ) : (
          <>
            <p className="muted" style={{ marginTop: 0 }}>
              Wklej pozycje jako <code>EAN;nazwa;ilość</code> (EAN może być pusty) albo JSON, albo wskaż plik.
            </p>
            <div className="field">
              <label htmlFor="inv-text">Pozycje faktury</label>
              <textarea
                id="inv-text"
                aria-label="Pozycje faktury"
                rows={5}
                value={text}
                onChange={(e) => setText(e.target.value)}
                style={{ width: "100%", fontFamily: "monospace" }}
              />
            </div>
            <div className="row" style={{ alignItems: "center", marginTop: 8 }}>
              <input
                type="file"
                accept=".csv,.txt,.json"
                aria-label="Plik z pozycjami"
                onChange={(e) => onFile(e.target.files?.[0])}
              />
              <button onClick={load} disabled={!text.trim()}>
                Wczytaj pozycje
              </button>
            </div>
            {errors.length > 0 && <p className="warn">{errors.join("; ")}</p>}
          </>
        )}
      </div>

      {rows.length > 0 && (
        <div className="panel">
          <div className="row" style={{ marginBottom: 10 }}>
            <div className="field">
              <label htmlFor="inv-no">Numer faktury</label>
              <input id="inv-no" aria-label="Numer faktury" value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="inv-sup">Dostawca</label>
              <input id="inv-sup" aria-label="Dostawca" value={supplier} onChange={(e) => setSupplier(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="inv-date">Data</label>
              <input id="inv-date" aria-label="Data faktury" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
          </div>
          <table>
            <thead>
              <tr>
                <th>Pozycja z faktury</th>
                <th>Dopasowany produkt</th>
                <th className="num">Ilość (szt)</th>
                <th>Status</th>
                <th>Akcja</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r, idx) => {
                const n = idx + 1;
                const q = search[r.id] ?? "";
                const options = new Map<string, string>();
                for (const c of r.candidates) options.set(keyOf(c.productId, c.presentationId), nameOf(keyOf(c.productId, c.presentationId)));
                if (r.chosen) options.set(keyOf(r.chosen.productId, r.chosen.presentationId), nameOf(keyOf(r.chosen.productId, r.chosen.presentationId)));
                if (q.trim()) {
                  for (const v of catalogRows.filter((v) => matchesQuery(v.productName, q)).slice(0, 15)) {
                    options.set(keyOf(v.productId, v.presentationId), v.productName);
                  }
                }
                const chosenKey = r.chosen ? keyOf(r.chosen.productId, r.chosen.presentationId) : "";
                const active = r.status !== "skip";
                return (
                  <tr key={r.id} data-testid="import-row" style={active ? undefined : { opacity: 0.5 }}>
                    <td>
                      {r.line.name}
                      {r.line.ean && <div className="muted">{r.line.ean}</div>}
                      {r.line.unit && <div className="muted">{r.line.unit}</div>}
                    </td>
                    <td>
                      {active && (
                        <>
                          <select
                            aria-label={`Dopasowanie wiersza ${n}`}
                            value={chosenKey}
                            onChange={(e) => e.target.value && choose(r, e.target.value)}
                          >
                            <option value="">— wybierz —</option>
                            {[...options].map(([k, name]) => (
                              <option key={k} value={k}>
                                {name}
                              </option>
                            ))}
                          </select>{" "}
                          <input
                            aria-label={`Szukaj dla wiersza ${n}`}
                            placeholder="szukaj w katalogu"
                            value={q}
                            onChange={(e) => setSearch((s) => ({ ...s, [r.id]: e.target.value }))}
                            style={{ width: 150 }}
                          />
                        </>
                      )}
                    </td>
                    <td className="num">
                      {r.needsMultiplier ? (
                        <>
                          {r.line.qty} ×{" "}
                          <input
                            type="number"
                            aria-label={`Mnożnik wiersza ${n}`}
                            placeholder="szt/opak."
                            value={r.multiplier ?? ""}
                            onChange={(e) => patch(r.id, (x) => setMultiplier(x, Number(e.target.value)))}
                            style={{ width: 70 }}
                          />{" "}
                          = {r.qtyInUnits || "?"}
                        </>
                      ) : (
                        r.qtyInUnits
                      )}
                      {r.warnings.map((w) => (
                        <div key={w} className="warn">
                          {w}
                        </div>
                      ))}
                    </td>
                    <td>{STATUS_LABEL[r.status]}</td>
                    <td>
                      {r.status === "ask" && r.chosen && !r.needsMultiplier && (
                        <button className="ghost" onClick={() => patch(r.id, (x) => chooseVariant(x, x.chosen!))}>
                          potwierdź
                        </button>
                      )}
                      {r.status !== "skip" && (
                        <button className="ghost" onClick={() => patch(r.id, markSkip)}>
                          pomiń
                        </button>
                      )}
                      {r.status === "skip" && (
                        <button className="ghost" onClick={() => patch(r.id, (x) => restore(x))}>
                          przywróć
                        </button>
                      )}
                      {r.status !== "new" && r.status !== "skip" && (
                        <button className="ghost" onClick={() => patch(r.id, markNew)}>
                          nowy
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <div className="row" style={{ marginTop: 10, alignItems: "center" }}>
            <button onClick={save} disabled={ready.length === 0}>
              Zapisz dostawę ({ready.length} poz., {total} szt)
            </button>
            <span className="muted">
              Zapisane zostaną tylko wiersze „dopasowano”. Nowe produkty i pominięte nie wchodzą do dostawy.
            </span>
          </div>
        </div>
      )}

      {saved && saved.deliveries.length > 0 && (
        <DeliveryUpdatePanel
          deliveries={saved.deliveries}
          catalog={report.catalog}
          branchId={report.branchId}
          label={saved.label}
        />
      )}
    </>
  );
}
