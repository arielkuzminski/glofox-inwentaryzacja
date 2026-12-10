// Laptop jako jedyna baza (ADR 0003): pokazuje kod QR, przyjmuje telefony i wpisuje
// ich spis na żywo do własnego ledgera. Telefon dostaje tylko wycinek do skanowania.

import { useEffect, useRef, useState } from "react";
import { ReportState } from "../model/types";
import {
  applyRemote,
  PAIR_PREFIX,
  Pairing,
  pairingUrl,
  phoneSubset,
  randomToken,
  sessionSource,
  SYNC_VERSION,
} from "../model/sync";
import { displayName } from "../model/quickCount";
import { HostPeer, LinkStatus, startHost } from "../sync/peerLink";

const HOST_KEY = "glofox-inw-host-sync";

function loadSession(): Pairing | null {
  try {
    const raw = localStorage.getItem(HOST_KEY);
    return raw ? (JSON.parse(raw) as Pairing) : null;
  } catch {
    return null;
  }
}

export function SyncHostPanel({
  report,
  update,
}: {
  report: ReportState;
  update: (fn: (r: ReportState) => ReportState) => void;
}) {
  const [session, setSession] = useState<Pairing | null>(loadSession);
  const [status, setStatus] = useState<LinkStatus>("connecting");
  const [detail, setDetail] = useState<string | null>(null);
  const [phones, setPhones] = useState(0);
  const [received, setReceived] = useState(0);
  const [lastEntry, setLastEntry] = useState<string | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [showQr, setShowQr] = useState(true);
  const reportRef = useRef(report);
  reportRef.current = report;
  const hostRef = useRef<ReturnType<typeof startHost> | null>(null);

  const url = session
    ? pairingUrl(window.location.origin + window.location.pathname, session)
    : null;

  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    void import("qrcode").then((QR) =>
      QR.toDataURL(url, { margin: 1, width: 320, errorCorrectionLevel: "M" }).then((d) => {
        if (!cancelled) setQr(d);
      }),
    );
    return () => {
      cancelled = true;
    };
  }, [url]);

  useEffect(() => {
    if (!session) return;
    const sendHello = (peer: HostPeer) => {
      const subset = phoneSubset(reportRef.current);
      if (subset) peer.send({ type: "hello", v: SYNC_VERSION, subset });
    };
    const host = startHost({
      hostId: session.hostId,
      secret: session.secret,
      onOpen: sendHello,
      onPeers: (n) => {
        setPhones(n);
        if (n > 0) setShowQr(false);
      },
      onStatus: (st, d) => {
        setStatus(st);
        setDetail(d ?? null);
      },
      onMessage: (peer, msg) => {
        if (msg.type !== "events") return;
        update((r) => applyRemote(r, { events: msg.events, unmatched: msg.unmatched }).report);
        const ids = [...msg.events.map((e) => e.id), ...msg.unmatched.map((u) => u.id)];
        peer.send({ type: "ack", v: SYNC_VERSION, ids });
        setReceived((n) => n + ids.length);
        const ev = msg.events[msg.events.length - 1];
        if (ev) {
          const p = reportRef.current.catalog.find((x) => x.productId === ev.productId);
          setLastEntry(`${p ? displayName(p.name) : ev.productId}: ${ev.qty} szt.`);
        } else if (msg.unmatched.length) {
          setLastEntry(`nieznany kod ${msg.unmatched[msg.unmatched.length - 1].code}`);
        }
      },
    });
    hostRef.current = host;
    return () => {
      host.close();
      hostRef.current = null;
    };
  }, [session, update]);

  // Nowszy snapshot na laptopie → telefony od razu dostają nowy katalog i stany.
  const source = sessionSource(report);
  useEffect(() => {
    if (!source) return;
    const subset = phoneSubset(reportRef.current);
    if (subset) hostRef.current?.broadcast({ type: "hello", v: SYNC_VERSION, subset });
  }, [source]);

  function start() {
    const p: Pairing = { hostId: PAIR_PREFIX + randomToken(), secret: randomToken() };
    localStorage.setItem(HOST_KEY, JSON.stringify(p));
    setShowQr(true);
    setReceived(0);
    setLastEntry(null);
    setSession(p);
  }

  function stop() {
    if (!confirm("Zakończyć sesję? Telefon straci połączenie, a do nowej trzeba zeskanować nowy kod.")) return;
    localStorage.removeItem(HOST_KEY);
    // Telefon dostaje `bye` i pokazuje „Sesja zakończona — zeskanuj nowy kod”, zamiast
    // w kółko próbować połączyć się z laptopem, którego już nie ma.
    hostRef.current?.close({ farewell: true });
    hostRef.current = null;
    setSession(null);
    setQr(null);
    setPhones(0);
  }

  if (!session) {
    return (
      <div className="row" style={{ marginTop: 10, alignItems: "center" }}>
        <button onClick={start} disabled={!source}>
          📱 Połącz telefon
        </button>
        {!source && <span className="muted">najpierw zaimportuj snapshot</span>}
      </div>
    );
  }

  const badge =
    phones > 0
      ? { cls: "ok", text: `🟢 Telefon połączony${phones > 1 ? ` (${phones})` : ""}` }
      : status === "online"
        ? { cls: "warn", text: "⏳ Czekam na telefon — zeskanuj kod aparatem iPhone'a" }
        : status === "connecting"
          ? { cls: "muted", text: "Łączę z siecią…" }
          : { cls: "err", text: `🔴 Brak połączenia${detail ? ` — ${detail}` : ""}` };

  return (
    <div className="sync-host">
      <div className="row" style={{ alignItems: "center" }}>
        <span className={`pill ${badge.cls}`}>{badge.text}</span>
        {received > 0 && (
          <span className="muted">
            odebrano {received} wpis(ów){lastEntry ? ` · ostatni: ${lastEntry}` : ""}
          </span>
        )}
        <button className="ghost" onClick={() => setShowQr((v) => !v)}>
          {showQr ? "Ukryj kod" : "Pokaż kod"}
        </button>
        <button className="ghost" onClick={stop}>
          Zakończ sesję
        </button>
      </div>
      {showQr && qr && (
        <div className="sync-qr">
          <img src={qr} alt="Kod QR do sparowania telefonu" width={240} height={240} />
          <p className="muted">
            Otwórz <strong>Aparat</strong> w iPhonie i skieruj na kod → stuknij w link. Telefon
            dostanie katalog i stany, a każdy wpis pojawi się tu w zakładce <em>Spis</em>.
          </p>
        </div>
      )}
    </div>
  );
}
