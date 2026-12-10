// Telefon sparowany z laptopem (ADR 0003): laptop jest JEDYNĄ bazą. Telefon trzyma
// tylko roboczą kopię wycinka z laptopa (katalog + stany + spis sesji) i kolejkę
// wpisów do wysłania. Własne pliki/snapshoty telefonu (tryb samodzielny) się z tym
// nie mieszają — to osobny stan pod osobnym kluczem.

import { useCallback, useEffect, useRef, useState } from "react";
import { emptyReport, ReportState } from "../model/types";
import {
  applyHello,
  Pairing,
  pendingSync,
  randomToken,
  samePairing,
  sessionSource,
  SYNC_VERSION,
  SyncMessage,
  unsentEntries,
} from "../model/sync";
import { joinHost, LinkStatus, SyncLink } from "./peerLink";

const STORE_KEY = "glofox-inw-phone-sync";
const DEVICE_KEY = "glofox-inw-device-id";

interface Stored {
  pairing: Pairing;
  report: ReportState;
  acked: string[];
  /** Laptop zakończył tę sesję (`bye`) — nie łączymy się, czekamy na nowy kod. Brak = false (stare zapisy). */
  ended?: boolean;
}

function readStored(): Stored | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? (JSON.parse(raw) as Stored) : null;
  } catch {
    return null; // uszkodzony wpis — zaczynamy od zera
  }
}

/**
 * Stan dla danej sesji. Inny laptop/sesja = czysta kopia (nie mieszamy danych dwóch laptopów),
 * ALE wpisy spisu, których poprzedni laptop nie potwierdził, przechodzą do nowej sesji —
 * inaczej przepadłyby po „Zakończ sesję” na laptopie. Nowy laptop łączy je po `id`.
 */
export function load(pairing: Pairing): Stored {
  const s = readStored();
  if (s && samePairing(s.pairing, pairing)) return s;
  const fresh: Stored = { pairing, report: emptyReport(), acked: [] };
  if (!s?.report?.ledger) return fresh;
  const carried = unsentEntries(s.report, new Set(s.acked ?? []));
  if (!carried.events.length && !carried.unmatched.length) return fresh;
  return {
    ...fresh,
    report: { ...fresh.report, ledger: carried.events, unmatchedCounts: carried.unmatched },
  };
}

/** Stały identyfikator telefonu — laptop po nim rozpoznaje to samo urządzenie po wznowieniu. */
export function deviceId(): string {
  try {
    const known = localStorage.getItem(DEVICE_KEY);
    if (known) return known;
    const id = randomToken();
    localStorage.setItem(DEVICE_KEY, id);
    return id;
  } catch {
    return randomToken();
  }
}

export function loadStoredPairing(): Pairing | null {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    return raw ? ((JSON.parse(raw) as Stored).pairing ?? null) : null;
  } catch {
    return null;
  }
}

export function forgetPairing(): void {
  localStorage.removeItem(STORE_KEY);
}

export interface PhoneSync {
  report: ReportState;
  update: (fn: (r: ReportState) => ReportState) => void;
  status: LinkStatus;
  detail: string | null;
  /** Ile wpisów spisu tej sesji czeka na potwierdzenie laptopa. */
  pending: number;
  /** Ile wpisów spisu tej sesji laptop potwierdził. */
  sent: number;
  /** Laptop zakończył sesję — trzeba zeskanować nowy kod. */
  ended: boolean;
}

export function usePhoneSync(
  pairing: Pairing,
  connect: typeof joinHost = joinHost,
): PhoneSync {
  const [state, setState] = useState<Stored>(() => load(pairing));
  const [status, setStatus] = useState<LinkStatus>("connecting");
  const [detail, setDetail] = useState<string | null>(null);
  const linkRef = useRef<SyncLink | null>(null);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch {
      // brak miejsca — dane i tak są w pamięci do końca sesji
    }
  }, [state]);

  const flush = useCallback(() => {
    const s = stateRef.current;
    // Wszystko, czego laptop nie potwierdził — także wpisy przeniesione z poprzedniej sesji
    // (mogą mieć inny snapshot). Laptop łączy je po id, więc powtórka niczego nie dubluje.
    const { events, unmatched } = unsentEntries(s.report, new Set(s.acked));
    if (events.length || unmatched.length)
      linkRef.current?.send({ type: "events", v: SYNC_VERSION, events, unmatched });
  }, []);

  const onMessage = useCallback((msg: SyncMessage) => {
    if (msg.type === "hello") {
      setState((s) => ({
        ...s,
        report: applyHello(s.report, msg.subset),
        // To, co przyszło z laptopa, laptop już ma — nie odsyłamy.
        acked: [
          ...new Set([
            ...s.acked,
            ...msg.subset.ledger.map((e) => e.id),
            ...msg.subset.unmatchedCounts.map((u) => u.id),
          ]),
        ],
      }));
      setTimeout(flush, 0);
    } else if (msg.type === "ack") {
      setState((s) => ({ ...s, acked: [...new Set([...s.acked, ...msg.ids])] }));
    } else if (msg.type === "bye") {
      // Laptop zamknął sesję: stare id już nie wróci, więc nie ponawiamy łączenia.
      setState((s) => ({ ...s, ended: true }));
    }
  }, [flush]);

  const ended = !!state.ended;
  useEffect(() => {
    if (ended) {
      setStatus("offline");
      setDetail("sesja zakończona na laptopie");
      return;
    }
    const link = connect({
      hostId: pairing.hostId,
      secret: pairing.secret,
      deviceId: deviceId(),
      onOpen: () => flush(),
      onMessage,
      onStatus: (st, d) => {
        setStatus(st);
        setDetail(d ?? null);
      },
    });
    linkRef.current = link;
    return () => {
      link.close();
      linkRef.current = null;
    };
  }, [pairing.hostId, pairing.secret, connect, onMessage, flush, ended]);

  // Każdy nowy wpis spisu leci od razu na laptop.
  useEffect(() => {
    flush();
  }, [state.report, flush]);

  const update = useCallback((fn: (r: ReportState) => ReportState) => {
    setState((s) => ({ ...s, report: fn(s.report) }));
  }, []);

  const source = sessionSource(state.report);
  const acked = new Set(state.acked);
  const counts = source ? pendingSync(state.report, source, new Set()) : { events: [], unmatched: [] };
  const sent = [...counts.events, ...counts.unmatched].filter((e) => acked.has(e.id)).length;
  // Niewysłane liczymy ze wszystkich sesji — także wpisy przeniesione z poprzedniego laptopa.
  const unsent = unsentEntries(state.report, acked);

  return {
    report: state.report,
    update,
    status,
    detail,
    pending: unsent.events.length + unsent.unmatched.length,
    sent,
    ended,
  };
}
