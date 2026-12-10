// Szybki spis na telefonie (adres #szybki-spis). Jedna decyzja na ekran:
// skan → produkt + stan Glofox → liczba na własnej klawiaturze → „Kolejny” → skan.
//
// Własna klawiatura, a nie <input>: iOS nie otworzy systemowej klawiatury po skanie
// (focus bez gestu użytkownika jest ignorowany) i robiłby zoom na małym polu.

import { useRef, useState } from "react";
import { GlofoxSnapshot, ReportState } from "../model/types";
import { ingestSnapshot, recordPhysicalCount } from "../model/ledger";
import { mergeReports } from "../model/merge";
import {
  addCount,
  addUnmatched,
  countedSoFar,
  displayName,
  findByCode,
  latestSnapshotSource,
  quickProgress,
  QuickVariant,
  unmatchedTotals,
} from "../model/quickCount";
import {
  assertSchema,
  exportReport,
  isReport,
  isSnapshot,
  normalizeReport,
  readJsonFile,
} from "../storage/file";
import { BarcodeScanner } from "./BarcodeScanner";
import { Pairing, pairingFromHash, samePairing } from "../model/sync";
import type { LinkStatus } from "../sync/peerLink";

/** Stan połączenia z laptopem, gdy telefon jest sparowany (laptop = jedyna baza). */
export interface QuickSyncInfo {
  /** Bieżąca sesja — kod QR tej samej sesji nie paruje drugi raz. */
  pairing: Pairing;
  status: LinkStatus;
  detail: string | null;
  pending: number;
  sent: number;
  /** Laptop zakończył sesję (`bye`). */
  ended: boolean;
  onUnpair: () => void;
}

type Target =
  | { kind: "variant"; v: QuickVariant }
  | { kind: "unknown"; code: string };

/** Ostatni zapis — do „Popraw”. `base` = stan spisu sprzed tego zapisu. */
interface LastEntry {
  target: Target;
  added: number;
  base: number;
}

type Screen = "start" | "scan" | "product" | "pick" | "pair";

const MAX_DIGITS = 4;

export function QuickCountView({
  report,
  update,
  replace,
  onExit,
  scanner = BarcodeScanner,
  sync,
  onPair,
}: {
  report: ReportState;
  update: (fn: (r: ReportState) => ReportState) => void;
  replace: (r: ReportState) => void;
  onExit: () => void;
  /** Podmieniany w testach — jsdom nie ma aparatu. */
  scanner?: typeof BarcodeScanner;
  /** Obecne = telefon sparowany z laptopem; dane przychodzą z laptopa. */
  sync?: QuickSyncInfo;
  /** Zeskanowano kod QR z laptopa. */
  onPair?: (p: Pairing) => void;
}) {
  const Scanner = scanner;
  const source = latestSnapshotSource(report);
  const [screen, setScreen] = useState<Screen>("start");
  const [target, setTarget] = useState<Target | null>(null);
  const [choices, setChoices] = useState<QuickVariant[]>([]);
  const [digits, setDigits] = useState("");
  const [correcting, setCorrecting] = useState(false);
  const [last, setLast] = useState<LastEntry | null>(null);
  const [query, setQuery] = useState("");
  /** Ostatni kod z aparatu — skaner ignoruje go, dopóki nie zniknie z kadru. */
  const [lastScanned, setLastScanned] = useState<string | null>(null);
  /** `fix` = komunikat po zapisie liczby — tylko wtedy jest „Popraw”. */
  const [msg, setMsg] = useState<{ text: string; cls: "ok" | "err"; fix?: boolean } | null>(null);
  /** „Odłącz” przy niewysłanych wpisach — pytamy na ekranie, z opcją zapisu pliku. */
  const [confirmUnpair, setConfirmUnpair] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<AudioContext | null>(null);

  function beep() {
    const ctx = audioRef.current;
    if (ctx) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = 1400;
      gain.gain.value = 0.15;
      osc.connect(gain).connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.08);
    }
    navigator.vibrate?.(60);
  }

  function startScanning() {
    // AudioContext musi powstać w geście użytkownika, inaczej iOS go wycisza.
    try {
      const AC =
        window.AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AC && !audioRef.current) audioRef.current = new AC();
      void audioRef.current?.resume();
    } catch {
      // bez dźwięku też się da
    }
    setMsg(null);
    setScreen("scan");
  }

  function startPairScan() {
    startScanning();
    setScreen("pair");
  }

  function open(t: Target, prefill = "") {
    setTarget(t);
    setDigits(prefill);
    setScreen("product");
  }

  function onPairScan(code: string) {
    const p = pairingFromHash(code);
    if (p && sync && samePairing(p, sync.pairing)) {
      setMsg({ text: "Już połączono z laptopem — skanuj produkty.", cls: "ok" });
      setScreen("start");
    } else if (p && onPair) {
      beep();
      setMsg(null);
      setScreen("start");
      onPair(p);
    } else {
      setMsg({ text: "To nie jest kod z laptopa. Na laptopie: „📱 Połącz telefon”.", cls: "err" });
    }
  }

  function lookup(input: string, fromCamera: boolean) {
    const term = input.trim();
    if (!term) return;
    // Kod QR z laptopa zeskanowany w trakcie liczenia — też paruje. Kod INNEJ sesji (laptop
    // zakończył poprzednią) przełącza telefon i przenosi niewysłane wpisy; ten sam — komunikat.
    const p = pairingFromHash(term);
    if (p) {
      if (sync && samePairing(p, sync.pairing))
        setMsg({ text: "Już połączono z laptopem — skanuj produkty.", cls: "ok" });
      else onPairScan(term);
      return;
    }
    if (!source) return;
    const found = findByCode(report, source, term);
    if (fromCamera) {
      beep();
      setLastScanned(term);
    }
    setCorrecting(false);
    setQuery("");
    if (found.length === 1) open({ kind: "variant", v: found[0] });
    else if (found.length > 1) {
      setChoices(found.slice(0, 30));
      setScreen("pick");
    } else if (/^\d{8,14}$/.test(term)) open({ kind: "unknown", code: term });
    else setMsg({ text: `Nic nie pasuje do „${term}”.`, cls: "err" });
  }

  function press(key: string) {
    if (key === "back") setDigits((d) => d.slice(0, -1));
    else setDigits((d) => (d === "0" ? key : (d + key).slice(0, MAX_DIGITS)));
  }

  function save() {
    if (!target || !source || digits === "") return;
    const n = Number(digits);
    if (target.kind === "variant") {
      const { productId, presentationId } = target.v;
      if (correcting && last) {
        // Popraw: ostatnie doliczenie zastąpione nową liczbą.
        update((r) =>
          recordPhysicalCount(r, {
            productId,
            presentationId,
            count: last.base + n,
            snapshotSource: source,
          }),
        );
        setLast({ ...last, added: n });
        setMsg({ text: `✓ Poprawiono: ${displayName(target.v.productName)} — razem ${last.base + n} szt.`, cls: "ok", fix: true });
      } else {
        const base = countedSoFar(report, source, productId, presentationId) ?? 0;
        update((r) => addCount(r, { productId, presentationId, add: n, snapshotSource: source }));
        setLast({ target, added: n, base });
        setMsg({
          text: `✓ ${displayName(target.v.productName)}: +${n}` + (base ? ` (razem ${base + n})` : ""),
          cls: "ok",
          fix: true,
        });
      }
    } else {
      const delta = correcting && last ? n - last.added : n;
      update((r) => addUnmatched(r, { code: target.code, qty: delta, snapshotSource: source }));
      setLast({ target, added: n, base: 0 });
      setMsg({ text: `✓ Nieznany kod ${target.code}: ${correcting ? "poprawiono na" : "+"}${n}`, cls: "ok", fix: true });
    }
    setCorrecting(false);
    setTarget(null);
    setDigits("");
    setScreen("scan");
  }

  function startCorrection() {
    if (!last) return;
    setCorrecting(true);
    open(last.target, String(last.added));
  }

  function cancel() {
    setCorrecting(false);
    setTarget(null);
    setDigits("");
    setScreen("scan");
  }

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const data = await readJsonFile<unknown>(file);
      if (isSnapshot(data)) {
        assertSchema(data.schemaVersion);
        update((r) => ingestSnapshot(r, data as GlofoxSnapshot));
        setMsg({ text: `Wgrano snapshot z ${fmtDate(data.capturedAt)}.`, cls: "ok" });
      } else if (isReport(data)) {
        assertSchema(data.schemaVersion);
        replace(mergeReports(report, normalizeReport(data)).report);
        setMsg({ text: "Wgrano plik z danymi.", cls: "ok" });
      } else {
        setMsg({ text: "To nie jest plik snapshotu Glofoxa.", cls: "err" });
      }
    } catch (err) {
      setMsg({ text: err instanceof Error ? err.message : String(err), cls: "err" });
    }
  }

  async function finish() {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, "-");
    const name = `glofox-spis-telefon-${stamp}.json`;
    const json = JSON.stringify({ ...report, generatedAt: new Date().toISOString() }, null, 2);
    const file = new File([json], name, { type: "application/json" });
    try {
      if (navigator.canShare?.({ files: [file] })) {
        await navigator.share({ files: [file], title: "Spis z telefonu" });
        setMsg({ text: "Plik wysłany. Na komputerze: „Importuj snapshot z bookmarkletu” → ten plik.", cls: "ok" });
        return;
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return; // zamknięte okno udostępniania
    }
    exportReport(report);
    setMsg({ text: "Plik pobrany (Pliki → Pobrane). Prześlij go na komputer.", cls: "ok" });
  }

  // ---------- widoki ----------

  if (screen === "pair") {
    return (
      <div className="qc">
        <Scanner active onCode={onPairScan} />
        <div className="qc-scanbar">
          <div className="qc-toast ok">
            <span>Skieruj aparat na kod QR na ekranie laptopa.</span>
          </div>
          {msg && msg.cls === "err" && <div className="qc-toast err">{msg.text}</div>}
          <button
            className="qc-link"
            onClick={() => {
              setMsg(null);
              setScreen("start");
            }}
          >
            Anuluj
          </button>
        </div>
      </div>
    );
  }

  if (!source || screen === "start") {
    const progress = source ? quickProgress(report, source) : null;
    const unknown = source ? unmatchedTotals(report, source) : [];
    return (
      <div className="qc">
        <div className="qc-start">
          <h1>Szybki spis</h1>
          {sync && <SyncBadge sync={sync} />}
          {source ? (
            <>
              <p className="qc-sub">Snapshot z {fmtDate(source)}</p>
              <p className="qc-progress">
                Policzone <strong>{progress!.counted}</strong> / {progress!.total}
                {unknown.length > 0 && <> · nieznane kody: {unknown.length}</>}
              </p>
              <button className="qc-big" onClick={startScanning}>
                📷 Skanuj
              </button>
              {sync ? (
                <>
                  {sync.ended && (
                    <button className="qc-big qc-secondary" onClick={startPairScan}>
                      🔗 Zeskanuj nowy kod z laptopa
                    </button>
                  )}
                  <p className="qc-hint">
                    {sync.ended
                      ? "Niewysłane wpisy zostają w telefonie i po zeskanowaniu nowego kodu trafią na laptop."
                      : "Każdy wpis trafia od razu na laptop (zakładka Spis). Plik nie jest potrzebny."}
                  </p>
                </>
              ) : (
                <>
                  <button className="qc-big qc-secondary" onClick={() => void finish()}>
                    Zakończ i wyślij plik
                  </button>
                  <button className="qc-link" onClick={() => fileRef.current?.click()}>
                    Wgraj nowszy snapshot
                  </button>
                  <p className="qc-hint">
                    Po spisie od razu wyślij plik — Safari kasuje dane stron po ok. 7 dniach bez wizyty.
                  </p>
                </>
              )}
            </>
          ) : sync ? (
            <>
              <p className="qc-sub">Czekam na katalog z laptopa…</p>
              {sync.ended && (
                <button className="qc-big" onClick={startPairScan}>
                  🔗 Zeskanuj nowy kod z laptopa
                </button>
              )}
            </>
          ) : (
            <>
              {onPair && (
                <button className="qc-big" onClick={startPairScan}>
                  🔗 Połącz z laptopem (kod QR)
                </button>
              )}
              <p className="qc-sub">
                Najpierw wgraj snapshot z Glofoxa (plik <code>glofox-snapshot-….json</code>).
              </p>
              <button className={onPair ? "qc-big qc-secondary" : "qc-big"} onClick={() => fileRef.current?.click()}>
                Wgraj snapshot
              </button>
            </>
          )}
          {msg && <p className={`qc-msg ${msg.cls}`}>{msg.text}</p>}
          {sync && confirmUnpair && sync.pending > 0 ? (
            <div className="qc-confirm" role="alertdialog" aria-label="Odłączyć od laptopa?">
              <p>
                <strong>
                  Masz {sync.pending} {unsentWord(sync.pending)} — po odłączeniu {sync.pending === 1 ? "przepadnie" : "przepadną"}.
                </strong>
              </p>
              <p className="qc-hint">
                Zapisz najpierw plik i zaimportuj go na laptopie („Importuj snapshot z bookmarkletu”).
              </p>
              <button className="qc-big" onClick={() => void finish()}>
                Zapisz plik z wpisami
              </button>
              <button className="qc-big qc-danger" onClick={sync.onUnpair}>
                Odłącz i usuń wpisy
              </button>
              <button className="qc-link" onClick={() => setConfirmUnpair(false)}>
                Anuluj
              </button>
            </div>
          ) : sync ? (
            <>
              {!sync.ended && sync.status === "offline" && (
                <button className="qc-link" onClick={startPairScan}>
                  Zeskanuj nowy kod z laptopa
                </button>
              )}
              <button
                className="qc-link"
                onClick={() => {
                  if (sync.pending > 0) setConfirmUnpair(true);
                  else if (confirm("Odłączyć telefon od laptopa?")) sync.onUnpair();
                }}
              >
                Odłącz od laptopa
              </button>
            </>
          ) : (
            <button className="qc-link" onClick={onExit}>
              Pełna wersja modułu
            </button>
          )}
          <input ref={fileRef} type="file" accept=".json" style={{ display: "none" }} onChange={onFile} />
        </div>
      </div>
    );
  }

  const prevCount =
    target?.kind === "variant"
      ? countedSoFar(report, source, target.v.productId, target.v.presentationId)
      : null;

  return (
    <div className="qc">
      <Scanner active={screen === "scan"} onCode={(c) => lookup(c, true)} ignoreCode={lastScanned} />

      {screen === "scan" && (
        <div className="qc-scanbar">
          {sync && <SyncBadge sync={sync} />}
          {msg && (
            <div className={`qc-toast ${msg.cls}`}>
              <span>{msg.text}</span>
              {last && msg.fix && (
                <button className="qc-toast-btn" onClick={startCorrection}>
                  Popraw
                </button>
              )}
            </div>
          )}
          <form
            className="qc-search"
            onSubmit={(e) => {
              e.preventDefault();
              lookup(query, false);
            }}
          >
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="albo wpisz kod / nazwę"
              enterKeyHint="search"
              aria-label="Kod albo nazwa"
            />
            <button type="submit">Szukaj</button>
          </form>
          <button
            className="qc-link"
            onClick={() => {
              setMsg(null); // np. „Nic nie pasuje do …” nie ma wisieć na ekranie startowym
              setScreen("start");
            }}
          >
            Koniec skanowania
          </button>
        </div>
      )}

      {screen === "pick" && (
        <div className="qc-sheet">
          <h2>Który to produkt?</h2>
          <div className="qc-choices">
            {choices.map((v) => (
              <button key={`${v.productId}::${v.presentationId}`} onClick={() => open({ kind: "variant", v })}>
                {displayName(v.productName)}
                {v.presentationName && <span className="muted"> · {v.presentationName}</span>}
              </button>
            ))}
          </div>
          <button className="qc-link" onClick={cancel}>
            Anuluj
          </button>
        </div>
      )}

      {screen === "product" && target && (
        <div className="qc-sheet">
          {target.kind === "variant" ? (
            <>
              <h2 className="qc-name">{displayName(target.v.productName)}</h2>
              {target.v.presentationName && <p className="qc-sub">{target.v.presentationName}</p>}
              <div className="qc-facts">
                <div>
                  <span>W Glofoxie</span>
                  <strong data-testid="qc-stock">{target.v.systemStock}</strong>
                </div>
                {prevCount !== null && !correcting && (
                  <div>
                    <span>Już policzone</span>
                    <strong>
                      {prevCount}
                      {digits !== "" && <small className="qc-sum"> → {prevCount + Number(digits)}</small>}
                    </strong>
                  </div>
                )}
              </div>
            </>
          ) : (
            <>
              <h2 className="qc-name qc-unknown">Nie ma w Glofoxie</h2>
              <p className="qc-sub">Kod {target.code} — policz i tak, trafi na listę nieznanych.</p>
            </>
          )}

          <p className="qc-label">
            {correcting ? "Popraw ostatnią liczbę" : prevCount !== null ? "Ile jeszcze doliczasz?" : "Ile policzyłeś?"}
          </p>
          <div className="qc-display" data-testid="qc-display">
            {digits || <span className="muted">0</span>}
          </div>

          <div className="qc-keypad">
            {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((k) => (
              <button key={k} onClick={() => press(k)}>
                {k}
              </button>
            ))}
            <button className="qc-key-muted" onClick={cancel}>
              Anuluj
            </button>
            <button onClick={() => press("0")}>0</button>
            <button className="qc-key-muted" onClick={() => press("back")} aria-label="Usuń cyfrę">
              ⌫
            </button>
          </div>

          <button className="qc-big qc-next" disabled={digits === ""} onClick={save}>
            Kolejny →
          </button>
        </div>
      )}
    </div>
  );
}

function SyncBadge({ sync }: { sync: QuickSyncInfo }) {
  const total = sync.sent + sync.pending;
  const [cls, text] = sync.ended
    ? ["err", `Sesja zakończona na laptopie — zeskanuj nowy kod${sync.pending ? ` (${sync.pending} wpis(ów) czeka, przeniosę je)` : ""}`]
    : sync.status === "online"
      ? sync.pending > 0
        ? ["warn", `🟢 Laptop · wysyłam… ${sync.sent}/${total}`]
        : ["ok", `🟢 Laptop połączony${total ? ` · zapisane ${sync.sent}/${total}` : ""}`]
      : sync.status === "connecting"
        ? ["muted", "Łączę z laptopem…"]
        : ["err", `🟠 Brak połączenia${sync.pending ? ` — ${sync.pending} wpis(ów) czeka` : ""}${sync.detail ? ` (${sync.detail})` : ""}`];
  return <div className={`qc-sync ${cls}`}>{text}</div>;
}

/** „1 niewysłany wpis”, „3 niewysłane wpisy”, „5 niewysłanych wpisów”. */
function unsentWord(n: number): string {
  if (n === 1) return "niewysłany wpis";
  const d = n % 10;
  const dd = n % 100;
  return d >= 2 && d <= 4 && (dd < 12 || dd > 14) ? "niewysłane wpisy" : "niewysłanych wpisów";
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString("pl-PL", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}
