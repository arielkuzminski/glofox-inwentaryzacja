import { useEffect, useRef, useState } from "react";
import { useReport, type PersistStatus } from "./state/store";
import { ingestSnapshot } from "./model/ledger";
import { mergeReports } from "./model/merge";
import {
  exportReport,
  isReport,
  isSnapshot,
  readJsonFile,
  assertSchema,
  normalizeReport,
} from "./storage/file";
import { BridgeView } from "./ui/BridgeView";
import { SnapshotView } from "./ui/SnapshotView";
import { DeliveriesView } from "./ui/DeliveriesView";
import { SalesView } from "./ui/SalesView";
import { AuditView } from "./ui/AuditView";
import { ExpiryView } from "./ui/ExpiryView";
import { OrdersView } from "./ui/OrdersView";
import { ReportView } from "./ui/ReportView";
import { CatalogCheckView } from "./ui/CatalogCheckView";
import { VatAuditView } from "./ui/VatAuditView";
import { SettingsView } from "./ui/SettingsView";
import { QuickCountView } from "./ui/QuickCountView";
import { SyncHostPanel } from "./ui/SyncHostPanel";
import { Pairing, pairingFromHash } from "./model/sync";
import { forgetPairing, loadStoredPairing, usePhoneSync } from "./sync/usePhoneSync";

/** Szybki spis na telefonie otwiera się z adresu …/#szybki-spis (zakładka na ekranie iPhone'a). */
const QUICK_HASH = "#szybki-spis";

type Tab =
  | "bridge"
  | "snapshot"
  | "deliveries"
  | "sales"
  | "audit"
  | "expiry"
  | "orders"
  | "report"
  | "settings";

/** Kolejność zakładek = kolejność tygodniowego przepływu pracy w klubie. */
const TABS: Array<{ id: Tab; label: string }> = [
  { id: "bridge", label: "Pobierz dane" },
  { id: "snapshot", label: "Stan / Snapshoty" },
  { id: "deliveries", label: "Dostawy" },
  { id: "sales", label: "Sprzedaż" },
  { id: "audit", label: "Spis (audyt)" },
  { id: "expiry", label: "Daty ważności" },
  { id: "orders", label: "Zamówienia" },
  { id: "report", label: "Raport" },
  { id: "settings", label: "Ustawienia" },
];

export function App() {
  const { report, update, replace, reset, persist } = useReport();
  const [tab, setTab] = useState<Tab>("snapshot");
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [quick, setQuick] = useState(() => window.location.hash.startsWith(QUICK_HASH));
  // Parowanie z laptopem: z kodu QR (…#szybki-spis?pair=…) albo zapamiętane z poprzedniej wizyty.
  const [pairing, setPairing] = useState<Pairing | null>(
    () => pairingFromHash(window.location.hash) ?? (window.location.hash.startsWith(QUICK_HASH) ? loadStoredPairing() : null),
  );

  // Sekret nie powinien wisieć w pasku adresu (historia, zakładka na ekranie początkowym).
  useEffect(() => {
    if (pairingFromHash(window.location.hash))
      history.replaceState(null, "", window.location.pathname + window.location.search + QUICK_HASH);
  }, [pairing]);

  useEffect(() => {
    const onHash = () => {
      const h = window.location.hash;
      setQuick(h.startsWith(QUICK_HASH));
      const p = pairingFromHash(h);
      if (p) setPairing(p);
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  async function runPersist(action: () => Promise<void>, ok: string) {
    setErr(null);
    setMsg(null);
    try {
      await action();
      setMsg(ok);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    setErr(null);
    setMsg(null);
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const data = await readJsonFile<unknown>(file);
      if (isSnapshot(data)) {
        assertSchema(data.schemaVersion);
        update((r) => ingestSnapshot(r, data));
        setMsg(
          `Zaimportowano snapshot z ${data.capturedAt} (${data.products.length} produktów).`,
        );
      } else if (isReport(data)) {
        assertSchema(data.schemaVersion);
        // SCALANIE, nie nadpisanie: plik z drugiego komputera ma dołożyć swoją
        // pracę, a nie skasować tutejszą. Ledger jest append-only, więc suma
        // po id jest bezstratna i idempotentna.
        const { report: merged, stats } = mergeReports(report, normalizeReport(data));
        replace(merged);
        setMsg(
          `Scalono plik z ${data.generatedAt.slice(0, 10)}: +${stats.events} zdarzeń, ` +
            `+${stats.audits} audytów, +${stats.batches} partii.`,
        );
      } else {
        setErr("Nie rozpoznano pliku — to ani snapshot, ani raport.");
      }
    } catch (e2) {
      setErr(e2 instanceof Error ? e2.message : String(e2));
    }
  }

  function onReset() {
    if (!confirm("Wyczyścić cały stan (kopia awaryjna + bieżące dane)?")) return;
    void reset().then(() => setMsg("Wyczyszczono stan."));
  }

  if (quick && pairing) {
    return (
      <PairedQuickCount
        // Nowa sesja = świeży stan hooka (load() przenosi niewysłane wpisy z poprzedniej).
        key={`${pairing.hostId}.${pairing.secret}`}
        pairing={pairing}
        onPair={setPairing}
        onUnpair={() => {
          forgetPairing();
          setPairing(null);
        }}
      />
    );
  }

  if (quick) {
    return (
      <QuickCountView
        onPair={setPairing}
        report={report}
        update={update}
        replace={replace}
        onExit={() => {
          window.location.hash = "";
        }}
      />
    );
  }

  return (
    <div className="app">
      <a className="qc-banner" href={QUICK_HASH}>
        📱 Szybki spis telefonem →
      </a>
      <h1>Glofox — Inwentaryzacja</h1>
      <p className="subtitle">
        Spis, krótkie daty, zamówienia i kontrola ubytków w jednym miejscu. Manko =
        stan Glofox − spis z natury. Dane zapisują się same do wybranego folderu.
      </p>

      <div className="panel">
        <div className="row" style={{ alignItems: "center" }}>
          <PersistBadge persist={persist} />
          {persist.status === "connected" ? (
            <>
              <button
                onClick={() =>
                  runPersist(persist.backupNow, "Zapisano kopię zapasową.")
                }
              >
                Zrób kopię teraz
              </button>
              <button
                className="ghost"
                onClick={() =>
                  runPersist(persist.disconnect, "Odłączono folder — dane zostają w przeglądarce.")
                }
              >
                Odłącz folder
              </button>
            </>
          ) : persist.status === "needs-permission" ? (
            <button
              onClick={() =>
                runPersist(persist.reconnect, "Wznowiono auto-zapis do folderu.")
              }
            >
              Wznów zapis do folderu
            </button>
          ) : persist.status === "disconnected" ? (
            <button
              onClick={() =>
                runPersist(
                  persist.connectDirectory,
                  "Podpięto folder danych — auto-zapis i kopie włączone.",
                )
              }
            >
              Wybierz folder danych
            </button>
          ) : null}
        </div>

        <div className="row" style={{ marginTop: 10 }}>
          <button onClick={() => fileRef.current?.click()}>
            Importuj snapshot z bookmarkletu
          </button>
          <button className="ghost" onClick={() => exportReport(report)}>
            Eksportuj kopię (JSON)
          </button>
          <button className="ghost" onClick={onReset}>
            Wyczyść stan
          </button>
          <input
            ref={fileRef}
            type="file"
            accept="application/json,.json"
            style={{ display: "none" }}
            onChange={onFile}
          />
        </div>
        <SyncHostPanel report={report} update={update} />
        {msg && <p className="ok" style={{ marginBottom: 0 }}>{msg}</p>}
        {err && <p className="err" style={{ marginBottom: 0 }}>{err}</p>}
      </div>

      <div className="tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={`tab ${tab === t.id ? "active" : ""}`}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === "bridge" && <BridgeView />}
      {tab === "snapshot" && <SnapshotView report={report} />}
      {tab === "deliveries" && (
        <DeliveriesView report={report} update={update} />
      )}
      {tab === "sales" && <SalesView report={report} />}
      {tab === "audit" && <AuditView report={report} update={update} />}
      {tab === "expiry" && <ExpiryView report={report} update={update} />}
      {tab === "orders" && <OrdersView report={report} update={update} />}
      {tab === "report" && (
        <>
          <ReportView report={report} />
          <CatalogCheckView catalog={report.catalog} />
          <VatAuditView catalog={report.catalog} />
        </>
      )}
      {tab === "settings" && <SettingsView report={report} update={update} />}
    </div>
  );
}

/**
 * Telefon sparowany kodem QR: tylko skaner i wpisywanie. Jedyną bazą jest laptop —
 * telefon pracuje na kopii wycinka z laptopa i odsyła każdy wpis na żywo.
 */
function PairedQuickCount({
  pairing,
  onPair,
  onUnpair,
}: {
  pairing: Pairing;
  onPair: (p: Pairing) => void;
  onUnpair: () => void;
}) {
  const sync = usePhoneSync(pairing);
  return (
    <QuickCountView
      report={sync.report}
      update={sync.update}
      replace={(r) => sync.update(() => r)}
      onExit={onUnpair}
      onPair={onPair}
      sync={{
        pairing,
        status: sync.status,
        detail: sync.detail,
        pending: sync.pending,
        sent: sync.sent,
        ended: sync.ended,
        onUnpair,
      }}
    />
  );
}

function PersistBadge({
  persist,
}: {
  persist: { status: PersistStatus; dirName: string | null; lastBackup: string | null };
}) {
  const map: Record<PersistStatus, { text: string; cls: string }> = {
    connected: {
      text:
        `Zapisywane do folderu ${persist.dirName ?? ""} ✓` +
        (persist.lastBackup ? ` · kopia z ${persist.lastBackup}` : ""),
      cls: "ok",
    },
    "needs-permission": {
      text: `Folder ${persist.dirName ?? ""} czeka na zgodę →`,
      cls: "warn",
    },
    disconnected: {
      text: "Tylko w przeglądarce — wskaż folder danych",
      cls: "warn",
    },
    unsupported: {
      text: "Ta przeglądarka nie zapisze do folderu (użyj Chrome/Edge; tu działa import/eksport)",
      cls: "muted",
    },
  };
  const { text, cls } = map[persist.status];
  return (
    <span className={`pill ${cls}`} style={{ marginRight: 8 }}>
      {text}
    </span>
  );
}
