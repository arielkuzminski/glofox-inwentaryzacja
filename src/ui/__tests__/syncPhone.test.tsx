// @vitest-environment jsdom
import { describe, it, expect, afterEach, beforeEach } from "vitest";
import { render, fireEvent, cleanup, act } from "@testing-library/react";
import { emptyReport, GlofoxSnapshot } from "../../model/types";
import { ingestSnapshot } from "../../model/ledger";
import { phoneSubset, SYNC_VERSION, SyncMessage } from "../../model/sync";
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
const fakeJoin: typeof joinHost = (opts) => {
  fromLaptop = opts.onMessage;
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

beforeEach(() => {
  sent = [];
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
