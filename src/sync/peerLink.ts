// Transport synchronizacji: WebRTC przez PeerJS (ADR 0002). Publiczny broker
// 0.peerjs.com tylko kojarzy urządzenia — dane lecą bezpośrednio (albo przez TURN
// PeerJS, gdy sieci się nie widzą), szyfrowane DTLS.
//
// PeerJS ładujemy dynamicznie: kto nie paruje telefonu, nie pobiera biblioteki.

import type { DataConnection, Peer as PeerType } from "peerjs";
import { parseMessage, SYNC_VERSION, SyncMessage } from "../model/sync";

export type LinkStatus = "connecting" | "online" | "offline";

/** Połączenie z drugim urządzeniem widziane przez UI — podmieniane w testach. */
export interface SyncLink {
  send(msg: SyncMessage): void;
  close(): void;
}

export interface HostPeer {
  id: string;
  send(msg: SyncMessage): void;
}

async function loadPeer(): Promise<typeof PeerType> {
  const mod = await import("peerjs");
  return mod.Peer;
}

const RETRY_DELAYS_MS = [1000, 2000, 5000, 10000];

/** Zamyka bez echa: zdjęte nasłuchy, żeby `close`/`disconnected` nie odpaliły kolejnej próby. */
function quietDestroy(p: PeerType | null) {
  if (!p) return;
  p.removeAllListeners();
  if (!p.destroyed) p.destroy();
}
function quietClose(c: DataConnection | null) {
  if (!c) return;
  c.removeAllListeners();
  c.close();
}
const CONNECT_TIMEOUT_MS = 12000;
/** Ile laptop czeka po `bye`, zanim zamknie połączenia — żeby wiadomość zdążyła dojść. */
const FAREWELL_MS = 500;

/**
 * Klucz urządzenia na laptopie: stały `deviceId` telefonu z metadanych połączenia.
 * Telefon przy każdym łączeniu dostaje nowy peer id, a stare połączenia na iOS długo
 * nie wygasają — liczenie po peer id dawało „Telefon połączony (3)” przy jednym telefonie.
 * Stary telefon (bez `deviceId`) — jak dawniej, po peer id.
 */
export function deviceKey(c: { peer: string; metadata?: unknown }): string {
  const m = c.metadata as { deviceId?: unknown } | undefined;
  return typeof m?.deviceId === "string" && m.deviceId ? `dev:${m.deviceId}` : `peer:${c.peer}`;
}

/**
 * Laptop: rejestruje się na brokerze pod stałym `hostId` i przyjmuje telefony
 * znające sekret z kodu QR. Po F5 stare id potrafi jeszcze chwilę wisieć na
 * brokerze (`unavailable-id`) — wtedy próbujemy ponownie co 3 s.
 */
export function startHost(opts: {
  hostId: string;
  secret: string;
  onOpen: (peer: HostPeer) => void;
  onMessage: (peer: HostPeer, msg: SyncMessage) => void;
  onPeers: (count: number) => void;
  onStatus: (status: LinkStatus, detail?: string) => void;
}): { broadcast(msg: SyncMessage): void; close(opts?: { farewell?: boolean }): void } {
  let closed = false;
  let peer: PeerType | null = null;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** Połączenia po urządzeniu (`deviceKey`), nie po peer id — jedno urządzenie = jeden wpis. */
  const conns = new Map<string, DataConnection>();

  const wrap = (c: DataConnection): HostPeer => ({ id: c.peer, send: (m) => void c.send(m) });
  const report = () => opts.onPeers(conns.size);

  async function boot() {
    if (closed) return;
    opts.onStatus("connecting");
    const Peer = await loadPeer();
    if (closed) return;
    const p = new Peer(opts.hostId);
    peer = p;
    p.on("open", () => opts.onStatus("online"));
    p.on("disconnected", () => {
      // Zerwane połączenie z brokerem; istniejące połączenia z telefonami żyją dalej.
      if (!closed && !p.destroyed) p.reconnect();
    });
    p.on("error", (err) => {
      if (closed) return;
      if (err.type === "unavailable-id" || err.type === "network" || err.type === "server-error" || err.type === "socket-error") {
        opts.onStatus("offline", err.type === "unavailable-id" ? "czekam na zwolnienie sesji…" : "brak połączenia z brokerem");
        quietDestroy(p);
        retryTimer = setTimeout(boot, 3000);
      }
    });
    p.on("connection", (c) => {
      if (c.metadata?.secret !== opts.secret) {
        c.on("open", () => c.close());
        return;
      }
      const key = deviceKey(c);
      c.on("open", () => {
        // Ten sam telefon po wznowieniu przychodzi z nowym połączeniem — stare zamykamy.
        const old = conns.get(key);
        if (old && old !== c) quietClose(old);
        conns.set(key, c);
        report();
        opts.onOpen(wrap(c));
      });
      c.on("data", (raw) => {
        const msg = parseMessage(raw);
        if (msg) opts.onMessage(wrap(c), msg);
      });
      const drop = () => {
        if (conns.get(key) === c) {
          conns.delete(key);
          report();
        }
      };
      c.on("close", drop);
      c.on("error", drop);
    });
  }

  function teardown() {
    if (retryTimer) clearTimeout(retryTimer);
    for (const c of conns.values()) quietClose(c);
    conns.clear();
    quietDestroy(peer);
  }

  void boot();
  return {
    broadcast(msg) {
      for (const c of conns.values()) if (c.open) void c.send(msg);
    },
    /** `farewell`: najpierw `bye` do telefonów („sesja zakończona”), zamknięcie chwilę później. */
    close(closeOpts) {
      if (closed) return;
      closed = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (closeOpts?.farewell && conns.size > 0) {
        for (const c of conns.values()) if (c.open) void c.send({ type: "bye", v: SYNC_VERSION });
        setTimeout(teardown, FAREWELL_MS);
      } else teardown();
    },
  };
}

/**
 * Telefon: łączy się z laptopem i sam wznawia połączenie (iOS zrywa je np. przy
 * przełączeniu aplikacji). Każda awaria = zniszcz wszystko i spróbuj od nowa
 * z narastającą przerwą — prościej i pewniej niż łatanie pojedynczych stanów.
 */
export function joinHost(opts: {
  hostId: string;
  secret: string;
  /** Stały identyfikator telefonu (`localStorage`), żeby laptop liczył urządzenia, nie połączenia. */
  deviceId?: string;
  onOpen: () => void;
  onMessage: (msg: SyncMessage) => void;
  onStatus: (status: LinkStatus, detail?: string) => void;
}): SyncLink {
  let closed = false;
  let attempt = 0;
  let peer: PeerType | null = null;
  let conn: DataConnection | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  function teardown() {
    if (timer) clearTimeout(timer);
    timer = null;
    quietClose(conn);
    conn = null;
    quietDestroy(peer);
    peer = null;
  }

  function retry(detail: string) {
    if (closed) return;
    teardown();
    opts.onStatus("offline", detail);
    const delay = RETRY_DELAYS_MS[Math.min(attempt, RETRY_DELAYS_MS.length - 1)];
    attempt += 1;
    timer = setTimeout(boot, delay);
  }

  async function boot() {
    if (closed) return;
    opts.onStatus("connecting");
    const Peer = await loadPeer();
    if (closed) return;
    const p = new Peer();
    peer = p;
    timer = setTimeout(() => retry("laptop nie odpowiada"), CONNECT_TIMEOUT_MS);
    p.on("error", (err) =>
      retry(err.type === "peer-unavailable" ? "laptop niedostępny — czy moduł jest otwarty?" : "brak sieci"),
    );
    p.on("open", () => {
      const c = p.connect(opts.hostId, {
        metadata: { secret: opts.secret, ...(opts.deviceId ? { deviceId: opts.deviceId } : {}) },
        reliable: true,
      });
      conn = c;
      c.on("open", () => {
        if (timer) clearTimeout(timer);
        timer = null;
        attempt = 0;
        opts.onStatus("online");
        opts.onOpen();
      });
      c.on("data", (raw) => {
        const msg = parseMessage(raw);
        if (msg) opts.onMessage(msg);
      });
      c.on("close", () => retry("połączenie zerwane"));
      c.on("error", () => retry("błąd połączenia"));
    });
  }

  // Powrót do Safari po przełączeniu aplikacji: nie czekaj na kolejną próbę.
  const onVisible = () => {
    if (document.visibilityState === "visible" && !conn?.open && !closed) {
      attempt = 0;
      teardown();
      void boot();
    }
  };
  document.addEventListener("visibilitychange", onVisible);

  void boot();
  return {
    send(msg) {
      if (conn?.open) void conn.send(msg);
    },
    close() {
      closed = true;
      document.removeEventListener("visibilitychange", onVisible);
      teardown();
    },
  };
}
