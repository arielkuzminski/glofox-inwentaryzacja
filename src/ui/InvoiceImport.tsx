import { Fragment, useMemo, useState } from "react";
import type { ReportState } from "../model/types";
import { recordDelivery } from "../model/ledger";
import { addExpiryBatch } from "../model/expiry";
import {
  buildImportRows,
  dateBeforeSnapshotWarning,
  localDay,
  findInvoiceDuplicates,
  invoiceBatchId,
  nextBatchId,
  normSupplier,
  parseDeliveryDate,
  duplicateWarning,
  expiryBatchesFor,
  newProductReady,
  parsedInvoiceToImport,
  setDraft,
  toNewProducts,
  type ParsedImport,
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
import type { DeliveryInput, NewProductItem, VatRate } from "../model/stockUpdate";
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
  // Data PRZYJĘCIA towaru — domyślnie dziś (lokalnie, nie UTC); faktura jej nie nadpisuje.
  const [date, setDate] = useState(() => localDay());
  const [invoiceDate, setInvoiceDate] = useState("");
  const [search, setSearch] = useState<Record<number, string>>({});
  const [saved, setSaved] = useState<{
    deliveries: DeliveryInput[];
    label: string;
    batchId: string;
    supplier: string;
    newProducts: NewProductItem[];
  } | null>(null);
  const [parserWarnings, setParserWarnings] = useState<string[]>([]);
  const [warningsAck, setWarningsAck] = useState(false);
  // zgoda na drugi wpis tej samej faktury dotyczy konkretnej pary (numer, dostawca)
  const [dupOkFor, setDupOkFor] = useState("");

  const nameOf = (k: string) => catalogRows.find((r) => keyOf(r.productId, r.presentationId) === k)?.productName ?? k;

  function load() {
    applyParsed(parseImportText(text));
  }

  function applyParsed(parsed: ParsedImport) {
    setErrors(parsed.errors);
    setParserWarnings(parsed.warnings ?? []);
    setWarningsAck(false);
    setRows(buildImportRows(parsed.lines, report.catalog));
    setSearch({});
    setSaved(null);
    if (parsed.invoiceNo) setInvoiceNo(parsed.invoiceNo);
    if (parsed.supplier) setSupplier(parsed.supplier);
    // Data wystawienia to tylko informacja — pole „Data” zostaje datą przyjęcia.
    setInvoiceDate(parsed.issueDate ? parsed.issueDate.slice(0, 10) : "");
  }

  async function onFile(f: File | undefined) {
    if (!f) return;
    if (/\.pdf$/i.test(f.name) || f.type === "application/pdf") {
      try {
        // pdfjs ładowany leniwie — nie puchnie główny bundle
        const [{ extractPdfText }, { parseInvoiceText }] = await Promise.all([
          import("../storage/pdfText"),
          import("../model/invoice"),
        ]);
        const buf = await (f.arrayBuffer ? f.arrayBuffer() : new Response(f).arrayBuffer());
        applyParsed(parsedInvoiceToImport(parseInvoiceText(await extractPdfText(buf))));
      } catch (e) {
        setErrors([`PDF: ${(e as Error).message}`]);
      }
      return;
    }
    setText(await f.text());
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
  const readyNew = rows.filter((r) => newProductReady(r, report.catalog));
  const total = ready.reduce((s, r) => s + r.qtyInUnits, 0);

  const at = parseDeliveryDate(date);
  const snapshotWarn = dateBeforeSnapshotWarning(date, report);
  const dups = findInvoiceDuplicates(report.ledger, invoiceNo, supplier);
  const dupKey = `${invoiceNo.trim().toLowerCase()}|${normSupplier(supplier)}`;
  const dupConfirmed = dups.length === 0 || dupOkFor === dupKey;
  const warningsOk = parserWarnings.length === 0 || warningsAck;
  const canSave = ready.length + readyNew.length > 0 && at !== null && dupConfirmed && warningsOk;

  function save() {
    if (!at || !canSave) return;
    const note = invoiceNo.trim() || undefined;
    const grouped = groupByVariant(ready);
    // JEDEN batchId na cały zapis; drugi zapis tej samej faktury dostaje dopisek #2
    const batchId = nextBatchId(report.ledger, invoiceBatchId(supplier, invoiceNo, grouped));
    update((rep) =>
      ready.reduce((acc, r) => {
        // partie z datą ważności — tylko dla pewnie dopasowanych wierszy (expiryBatchesFor sprawdza rowReady)
        const withBatches = expiryBatchesFor(r).reduce(
          (a2, b) =>
            addExpiryBatch(a2, {
              productId: r.chosen!.productId,
              presentationId: r.chosen!.presentationId,
              expiryDate: b.expiryDate,
              qty: b.qty,
              note: [note ? `faktura ${note}` : "", b.note].filter(Boolean).join(", "),
              at,
            }),
          acc,
        );
        return recordDelivery(withBatches, {
            productId: r.chosen!.productId,
            presentationId: r.chosen!.presentationId,
            qty: r.qtyInUnits,
            at,
            note,
            source: "invoice",
            invoiceNo: note,
            supplier: supplier.trim() || undefined,
            batchId,
        });
      }, rep),
    );
    setSaved({
      deliveries: grouped,
      label: invoiceNo.trim(),
      batchId,
      supplier: supplier.trim(),
      newProducts: toNewProducts(rows, report.catalog),
    });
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
              Wskaż PDF faktury (Trec/Bodypak, WK DZIK, SFD), wklej pozycje jako <code>EAN;nazwa;ilość</code> (EAN może być pusty) albo JSON.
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
                accept=".pdf,.csv,.txt,.json"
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
              <input id="inv-date" aria-label="Data przyjęcia" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            {invoiceDate && (
              <span className="muted" data-testid="invoice-date" style={{ alignSelf: "flex-end", paddingBottom: 8 }}>
                data faktury: {invoiceDate}
              </span>
            )}
          </div>
          <p className="muted" style={{ marginTop: 0 }}>
            Data = <strong>data przyjęcia towaru</strong> (nie data faktury). Dostawy sprzed ostatniego snapshotu nie
            wejdą do rozbieżności księgowej.
          </p>
          {at === null && <p className="warn">Podaj poprawną datę przyjęcia towaru (RRRR-MM-DD) — bez niej nie zapiszę dostawy.</p>}
          {snapshotWarn && <p className="warn">{snapshotWarn}</p>}
          {parserWarnings.length > 0 && (
            <div className="warn" data-testid="parser-warnings">
              <strong>Parser faktury zgłosił ostrzeżenia:</strong>
              <ul>
                {parserWarnings.map((w) => (
                  <li key={w}>{w}</li>
                ))}
              </ul>
              <label>
                <input
                  type="checkbox"
                  aria-label="Rozumiem ostrzeżenia, zapisz mimo to"
                  checked={warningsAck}
                  onChange={(e) => setWarningsAck(e.target.checked)}
                />{" "}
                rozumiem, zapisz mimo to
              </label>
            </div>
          )}
          {dups.length > 0 && (
            <div className="warn" data-testid="duplicate-invoice">
              Ta faktura była już wpisana dnia {new Date(dups[0].at).toLocaleDateString("pl-PL")}; wpisać drugi raz?{" "}
              <label>
                <input
                  type="checkbox"
                  aria-label="Wpisz drugi raz tę fakturę"
                  checked={dupOkFor === dupKey}
                  onChange={(e) => setDupOkFor(e.target.checked ? dupKey : "")}
                />{" "}
                tak, wpisz drugi raz
              </label>
            </div>
          )}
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
                const dup = duplicateWarning(r, report.catalog);
                return (
                  <Fragment key={r.id}>
                  <tr data-testid="import-row" style={active ? undefined : { opacity: 0.5 }}>
                    <td>
                      {r.line.name}
                      {r.line.ean && <div className="muted">{r.line.ean}</div>}
                      {r.line.unit && <div className="muted">{r.line.unit}</div>}
                      {r.ambiguous && (
                        <div className="warn">kilka wariantów pasuje tak samo — wybierz właściwy</div>
                      )}
                      {(r.line.batches?.length ?? 0) > 0 && (
                        <div className="muted">partie z datą ważności: {r.line.batches!.length}</div>
                      )}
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
                      {r.status === "ask" && r.chosen && !r.ambiguous && (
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
                  {r.status === "new" && r.draft && (
                    <tr data-testid="new-product-form">
                      <td colSpan={5}>
                        <div className="row" style={{ alignItems: "flex-end" }}>
                          <div className="field" style={{ minWidth: 280 }}>
                            <label>Nowy produkt — nazwa</label>
                            <input
                              aria-label={`Nazwa nowego produktu ${n}`}
                              value={r.draft.name}
                              onChange={(e) => patch(r.id, (x) => setDraft(x, { name: e.target.value }))}
                            />
                          </div>
                          <div className="field">
                            <label>Cena sprzedaży (zł)</label>
                            <input
                              type="number"
                              step="0.01"
                              aria-label={`Cena sprzedaży ${n}`}
                              value={r.draft.price ?? ""}
                              onChange={(e) =>
                                patch(r.id, (x) =>
                                  setDraft(x, { price: e.target.value === "" ? undefined : Number(e.target.value) }),
                                )
                              }
                              style={{ width: 90 }}
                            />
                          </div>
                          <div className="field">
                            <label>VAT</label>
                            <select
                              aria-label={`Stawka VAT ${n}`}
                              value={r.draft.vatRate ?? ""}
                              onChange={(e) =>
                                patch(r.id, (x) =>
                                  setDraft(x, { vatRate: e.target.value ? (Number(e.target.value) as VatRate) : undefined }),
                                )
                              }
                            >
                              <option value="">—</option>
                              <option value="5">5%</option>
                              <option value="8">8%</option>
                              <option value="23">23%</option>
                            </select>
                          </div>
                          <span className="muted">stan początkowy: {r.qtyInUnits || "?"}</span>
                        </div>
                        {dup && (
                          <div className="warn">
                            {dup}{" "}
                            <label>
                              <input
                                type="checkbox"
                                aria-label={`Potwierdzam brak duplikatu ${n}`}
                                checked={r.draft.dupConfirmed}
                                onChange={(e) => patch(r.id, (x) => setDraft(x, { dupConfirmed: e.target.checked }))}
                              />{" "}
                              to na pewno nowy produkt
                            </label>
                          </div>
                        )}
                        {newProductReady(r, report.catalog) ? (
                          <span className="muted">gotowy do założenia</span>
                        ) : (
                          <span className="muted">uzupełnij cenę i VAT, żeby go założyć</span>
                        )}
                      </td>
                    </tr>
                  )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          <div className="row" style={{ marginTop: 10, alignItems: "center" }}>
            <button onClick={save} disabled={!canSave}>
              Zapisz dostawę ({ready.length} poz., {total} szt{readyNew.length > 0 ? `, nowych: ${readyNew.length}` : ""})
            </button>
            <span className="muted">
              Do ledgera trafią tylko wiersze „dopasowano”. Nowe produkty (z ceną i VAT) pójdą do pliku aktualizacji
              i zostaną założone w Glofoxie — ich stan wejdzie do ledgera dopiero po odświeżeniu snapshotu.
              Pominięte nie wchodzą nigdzie.
            </span>
          </div>
        </div>
      )}

      {saved && (saved.deliveries.length > 0 || saved.newProducts.length > 0) && (
        <DeliveryUpdatePanel
          deliveries={saved.deliveries}
          catalog={report.catalog}
          branchId={report.branchId}
          label={saved.label}
          batchId={saved.batchId}
          supplier={saved.supplier}
          newProducts={saved.newProducts}
        />
      )}
    </>
  );
}
