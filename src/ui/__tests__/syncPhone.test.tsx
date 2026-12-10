// @vitest-environment jsdom
import { useState } from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { render, fireEvent, cleanup, act } from "@testing-library/react";
import { emptyReport, GlofoxSnapshot } from "../../model/types";
import { ingestSnapshot } from "../../model/ledger";
import { Pairing, pairingUrl, phoneSubset, SYNC_VERSION, SyncMessage } from "../../model/sync";
import { usePhoneSync } from "../../sync/usePhoneSync";
import type { joinHost } from "../../sync/peerLink";
import { QuickCountView } from "../QuickCountView";

const SRC = "2026-12-07T18:27:18.072Z";
const PAIR = { hostId: "glofox-inw-test", secret: "sekret" };

function snap(): GlofoxSnapshot {
  return {
    schemaVersion: 1,
    capturedAt: SRC,
    products: [{ productId: "A", name: "5901783950764 OSHEE ZERO GRAPEFRUIT [k]", presentations: [{ presentationId: "1", name: "", stock: 2, price: 6 }] }],
    sales: [],
  };
}

/** Fałszywe łącze: test gra rolę laptopa. */
let sent: SyncMessage[] = [];
let fromLaptop: (m: SyncMessage) => void = () => {};
let joins: Array<{ hostId: string; deviceId?: string }> = [];
const fakeJoin: typeof joinHost = (opts) => {
  fromLaptop = opts.onMessage;
  joins.push({ hostId: opts.hostId, deviceId: opts.deviceId });
  setTimeout(() => {
    opts.onStatus("online");
    opts.onOpen();
  }, 0);
  return { send: (m) => void sent.push(m), close: () => {} };
};

let emit: (code: string) => void = () => {};
function FakeScanner({ active, onCode }: { active: boolean; onCode: (c: string) => void }) {
  emit = (c) => {
    if (active) onCode(c);
  };
  return null;
}

function Paired() {
  const s = usePhoneSync(PAIR, fakeJoin);
  return (
    <QuickCountView
      report={s.report}
      update={s.update}
      replace={(r) => s.update(() => r)}
      onExit={() => {}}
      scanner={FakeScanner}
      sync={{ status: s.status, detail: s.detail, pending: s.pending, sent: s.sent, onUnpair: () => {} }}
    />
  );
}

/** Jak `PairedQuickCount` w App: nowa sesja (inny kod QR) = nowy klucz i świeży hook. */
let unpaired = 0;
function Session({ pairing, onPair }: { pairing: Pairing; onPair: (p: Pairing) => void }) {
  const s = usePhoneSync(pairing, fakeJoin);
  return (
    <QuickCountView
      report={s.report}
      update={s.update}
      replace={(r) => s.update(() => r)}
      onExit={() => {}}
      onPair={onPair}
      scanner={FakeScanner}
      sync={{
        pairing,
        status: s.status,
        detail: s.detail,
        pending: s.pending,
        sent: s.sent,
        ended: s.ended,
        onUnpair: () => void (unpaired += 1),
      }}
    />
  );
}
function Switchable() {
  const [pairing, setPairing] = useState<Pairing>(PAIR);
  return <Session key={`${pairing.hostId}.${pairing.secret}`} pairing={pairing} onPair={setPairing} />;
}

const PAIR2 = { hostId: "glofox-inw-nowy", secret: "sekret2" };
const tick = () => new Promise((r) => setTimeout(r, 1));

async function helloAndCount(c: ReturnType<typeof render>) {
  const laptop = ingestSnapshot(emptyReport(), snap());
  await act(async () => {
    await tick();
    fromLaptop({ type: "hello", v: SYNC_VERSION, subset: phoneSubset(laptop)! });
  });
  fireEvent.click(c.getByText("📷 Skanuj"));
  act(() => emit("5901783950764"));
  fireEvent.click(c.getByText("6"));
  fireEvent.click(c.getByText("Kolejny →"));
  const ev = sent.filter((m) => m.type === "events").pop() as Extract<SyncMessage, { type: "events" }>;
  return ev.events[0].id;
}

beforeEach(() => {
  sent = [];
  joins = [];
  unpaired = 0;
  localStorage.clear();
});
afterEach(() => cleanup());

describe("Telefon sparowany z laptopem", () => {
  it("dostaje katalog z laptopa, wysyła wpis i pokazuje potwierdzenie", async () => {
    const { getByText, findByText } = render(<Paired />);
    expect(getByText("Czekam na katalog z laptopa…")).toBeTruthy();

    const laptop = ingestSnapshot(emptyReport(), snap());
    await act(async () => {
      await new Promise((r) => setTimeout(r, 1));
      fromLaptop({ type: "hello", v: SYNC_VERSION, subset: phoneSubset(laptop)! });
    });
    expect(await findByText("📷 Skanuj")).toBeTruthy();

    fireEvent.click(getByText("📷 Skanuj"));
    act(() => emit("5901783950764"));
    fireEvent.click(getByText("6"));
    fireEvent.click(getByText("Kolejny →"));

    const events = sent.filter((m) => m.type === "events");
    expect(events.length).toBeGreaterThan(0);
    const last = events[events.length - 1] as Extract<SyncMessage, { type: "events" }>;
    expect(last.events.map((e) => [e.type, e.qty])).toEqual([["PHYSICAL_COUNT", 6]]);
    expect(getByText(/wysyłam… 0\/1/)).toBeTruthy();

    act(() => fromLaptop({ type: "ack", v: SYNC_VERSION, ids: last.events.map((e) => e.id) }));
    expect(getByText(/zapisane 1\/1/)).toBeTruthy();
  });
});

describe("Telefon po zakończeniu sesji na laptopie", () => {
  it("„bye” → komunikat o końcu sesji zamiast „laptop niedostępny”", async () => {
    const c = render(<Switchable />);
    await helloAndCount(c);
    act(() => fromLaptop({ type: "bye", v: SYNC_VERSION }));
    expect(c.getByText(/Sesja zakończona na laptopie — zeskanuj nowy kod \(1 wpis\(ów\) czeka, przeniosę je\)/)).toBeTruthy();
    expect(c.queryByText(/laptop niedostępny/)).toBeNull();
  });

  it("kod QR INNEJ sesji przełącza telefon i wysyła nowemu laptopowi niewysłane wpisy", async () => {
    const c = render(<Switchable />);
    const id = await helloAndCount(c);
    act(() => fromLaptop({ type: "bye", v: SYNC_VERSION }));
    sent = [];

    // telefon jest na ekranie skanowania — skanuje nowy kod z laptopa
    act(() => emit(pairingUrl("https://example.test/", PAIR2)));
    await act(async () => {
      await tick();
    });
    expect(joins.map((j) => j.hostId)).toEqual([PAIR.hostId, PAIR2.hostId]);
    const events = sent.filter((m) => m.type === "events") as Array<Extract<SyncMessage, { type: "events" }>>;
    expect(events.length).toBeGreaterThan(0);
    expect(events[events.length - 1].events.map((e) => e.id)).toContain(id);

    // nowy laptop potwierdza → nic już nie czeka; zapis w localStorage = nowa sesja
    await act(async () => {
      fromLaptop({ type: "hello", v: SYNC_VERSION, subset: phoneSubset(ingestSnapshot(emptyReport(), snap()))! });
      await tick();
      fromLaptop({ type: "ack", v: SYNC_VERSION, ids: [id] });
    });
    expect(c.getByText(/zapisane 1\/1/)).toBeTruthy();
    expect(JSON.parse(localStorage.getItem("glofox-inw-phone-sync")!).pairing).toEqual(PAIR2);
  });

  it("kod QR tej samej sesji → „Już połączono”, bez przycisku „Popraw”", async () => {
    const c = render(<Switchable />);
    await helloAndCount(c);
    expect(c.getByText("Popraw")).toBeTruthy(); // po zapisie liczby jest
    act(() => emit(pairingUrl("https://example.test/", PAIR)));
    expect(c.getByText("Już połączono z laptopem — skanuj produkty.")).toBeTruthy();
    expect(c.queryByText("Popraw")).toBeNull();
    expect(joins).toHaveLength(1);
  });

  it("„Odłącz” przy niewysłanych wpisach ostrzega na ekranie i proponuje zapis pliku (bez window.confirm)", async () => {
    const confirmSpy = vi.spyOn(window, "confirm");
    const c = render(<Switchable />);
    await helloAndCount(c);
    fireEvent.click(c.getByText("Koniec skanowania"));
    fireEvent.click(c.getByText("Odłącz od laptopa"));
    expect(confirmSpy).not.toHaveBeenCalled();
    expect(c.getByText("Masz 1 niewysłany wpis — po odłączeniu przepadnie.")).toBeTruthy();
    expect(c.getByText("Zapisz plik z wpisami")).toBeTruthy();
    fireEvent.click(c.getByText("Anuluj"));
    expect(unpaired).toBe(0);
    fireEvent.click(c.getByText("Odłącz od laptopa"));
    fireEvent.click(c.getByText("Odłącz i usuń wpisy"));
    expect(unpaired).toBe(1);
    confirmSpy.mockRestore();
  });

  it("telefon wysyła stały deviceId — ten sam po zmianie sesji", async () => {
    const c = render(<Switchable />);
    await helloAndCount(c);
    act(() => emit(pairingUrl("https://example.test/", PAIR2)));
    await act(async () => {
      await tick();
    });
    expect(joins).toHaveLength(2);
    expect(joins[0].deviceId).toMatch(/^[a-z2-7]{26}$/);
    expect(joins[1].deviceId).toBe(joins[0].deviceId);
  });

  it("stary zapis w localStorage (bez pola ended) wczytuje się jak dawniej", async () => {
    const laptop = ingestSnapshot(emptyReport(), snap());
    const subset = phoneSubset(laptop)!;
    localStorage.setItem(
      "glofox-inw-phone-sync",
      JSON.stringify({ pairing: PAIR, report: { ...emptyReport(), catalog: subset.catalog, ledger: subset.ledger }, acked: [] }),
    );
    const c = render(<Switchable />);
    expect(c.getByText("📷 Skanuj")).toBeTruthy();
    await act(async () => {
      await tick();
    });
    expect(joins).toHaveLength(1);
  });
});
