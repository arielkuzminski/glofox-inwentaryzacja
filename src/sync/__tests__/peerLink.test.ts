import { describe, it, expect, vi, beforeEach } from "vitest";
import { SYNC_VERSION, SyncMessage } from "../../model/sync";

/** Atrapa PeerJS: test gra rolę brokera i telefonów. */
type Handler = (...args: unknown[]) => void;
class Emitter {
  handlers = new Map<string, Handler[]>();
  on(ev: string, fn: Handler) {
    this.handlers.set(ev, [...(this.handlers.get(ev) ?? []), fn]);
    return this;
  }
  emit(ev: string, ...args: unknown[]) {
    for (const fn of this.handlers.get(ev) ?? []) fn(...args);
  }
  removeAllListeners() {
    this.handlers.clear();
  }
}
class FakeConn extends Emitter {
  open = false;
  closed = false;
  sent: SyncMessage[] = [];
  constructor(
    public peer: string,
    public metadata: unknown,
  ) {
    super();
  }
  send(m: SyncMessage) {
    this.sent.push(m);
  }
  close() {
    this.closed = true;
    this.open = false;
  }
  connect() {
    this.open = true;
    this.emit("open");
  }
}
let lastPeer: FakePeer | null = null;
class FakePeer extends Emitter {
  destroyed = false;
  constructor(public id?: string) {
    super();
    lastPeer = this;
  }
  destroy() {
    this.destroyed = true;
  }
}
vi.mock("peerjs", () => ({ Peer: FakePeer }));

const { startHost, deviceKey } = await import("../peerLink");

/** Czeka, aż `startHost` doładuje (dynamicznie) PeerJS i zarejestruje się „na brokerze”. */
const booted = () => vi.waitFor(() => expect(lastPeer).not.toBeNull());

function host() {
  const peers: number[] = [];
  const h = startHost({
    hostId: "glofox-inw-test",
    secret: "s",
    onOpen: () => {},
    onMessage: () => {},
    onPeers: (n) => peers.push(n),
    onStatus: () => {},
  });
  return { h, peers };
}

function phone(peerId: string, deviceId?: string) {
  const c = new FakeConn(peerId, { secret: "s", ...(deviceId ? { deviceId } : {}) });
  lastPeer!.emit("connection", c);
  c.connect();
  return c;
}

beforeEach(() => {
  lastPeer = null;
});

describe("Laptop liczy urządzenia, nie połączenia", () => {
  it("ten sam telefon z nowym peer id (wznowienie na iOS) = nadal jeden telefon, stare połączenie zamknięte", async () => {
    const { peers } = host();
    await booted();
    const first = phone("losowy-1", "telefon-ariela");
    const second = phone("losowy-2", "telefon-ariela");
    phone("losowy-3", "telefon-ariela");
    expect(peers[peers.length - 1]).toBe(1);
    expect(first.closed).toBe(true);
    expect(second.closed).toBe(true);
  });

  it("dwa różne telefony = 2; stary telefon bez deviceId liczony po peer id jak dawniej", async () => {
    const { peers } = host();
    await booted();
    phone("losowy-1", "telefon-a");
    phone("losowy-2", "telefon-b");
    phone("losowy-3");
    expect(peers[peers.length - 1]).toBe(3);
    expect(deviceKey({ peer: "p", metadata: { secret: "s" } })).toBe("peer:p");
    expect(deviceKey({ peer: "p", metadata: { secret: "s", deviceId: "d" } })).toBe("dev:d");
  });

  it("zamknięcie starego połączenia po wznowieniu nie zmniejsza licznika", async () => {
    const { peers } = host();
    await booted();
    const first = phone("losowy-1", "telefon-a");
    phone("losowy-2", "telefon-a");
    first.emit("close"); // spóźnione „close” starego połączenia (nasłuchy i tak zdjęte)
    expect(peers[peers.length - 1]).toBe(1);
  });
});

describe("Zakończ sesję — pożegnanie z telefonem", () => {
  it("close({ farewell }) wysyła „bye”, a połączenia zamyka chwilę później", async () => {
    const { h } = host();
    await booted();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      const c = phone("losowy-1", "telefon-a");
      h.close({ farewell: true });
      expect(c.sent).toEqual([{ type: "bye", v: SYNC_VERSION }]);
      expect(c.closed).toBe(false);
      h.close(); // sprzątanie efektu Reacta nie ucina pożegnania
      expect(c.closed).toBe(false);
      vi.advanceTimersByTime(600);
      expect(c.closed).toBe(true);
      expect(lastPeer!.destroyed).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});
