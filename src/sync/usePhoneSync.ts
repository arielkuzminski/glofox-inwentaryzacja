// Telefon sparowany z laptopem (ADR 0003): laptop jest JEDYNĄ bazą. Telefon trzyma
// tylko roboczą kopię wycinka z laptopa (katalog + stany + spis sesji) i kolejkę
// wpisów do wysłania. Własne pliki/snapshoty telefonu (tryb samodzielny) się z tym
// nie mieszają — to osobny stan pod osobnym kluczem.

import { useCallback, useEffect, useRef, useState } from "react";
import { emptyReport, ReportState } from "../model/types";
import { applyHello, Pairing, pendingSync, sessionSource, SYNC_VERSION, SyncMessage } from "../model/sync";
import { joinHost, LinkStatus, SyncLink } from "./peerLink";

const STORE_KEY = "glofox-inw-phone-sync";

interface Stored {
  pairing: Pairing;
  report: ReportState;
  acked: string[];
}

function load(pairing: Pairing): Stored {
  try {
    const raw = localStorage.getItem(STORE_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Stored;
      // Inny laptop/sesja = czysta kopia; nie mieszamy danych dwóch laptopów.
      if (s.pairing?.hostId === pairing.hostId && s.pairing?.secret === pairing.secret) return s;
    }
  } catch {
    // uszkodzony wpis — zaczynamy od zera
  }
  return { pairing, report: emptyReport(), acked: [] };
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
    const source = sessionSource(s.report);
    if (!source) return;
    const { events, unmatched } = pendingSync(s.report, source, new Set(s.acked));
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
    }
  }, [flush]);

  useEffect(() => {
    const link = connect({
      hostId: pairing.hostId,
      secret: pairing.secret,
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
  }, [pairing.hostId, pairing.secret, connect, onMessage, flush]);

  // Każdy nowy wpis spisu leci od razu na laptop.
  useEffect(() => {
    flush();
  }, [state.report, flush]);

  const update = useCallback((fn: (r: ReportState) => ReportState) => {
    setState((s) => ({ ...s, report: fn(s.report) }));
  }, []);

  const source = sessionSource(state.report);
  const counts = source ? pendingSync(state.report, source, new Set()) : { events: [], unmatched: [] };
  const all = counts.events.length + counts.unmatched.length;
  const acked = new Set(state.acked);
  const sent = [...counts.events, ...counts.unmatched].filter((e) => acked.has(e.id)).length;

  return { report: state.report, update, status, detail, pending: all - sent, sent };
}
