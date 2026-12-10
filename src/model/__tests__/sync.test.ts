import { describe, it, expect } from "vitest";
import { emptyReport, GlofoxSnapshot, ReportState } from "../types";
import { ingestSnapshot, physicalCountMap, recordPhysicalCount, recordDelivery } from "../ledger";
import { addCount, addUnmatched } from "../quickCount";
import {
  applyHello,
  applyRemote,
  pairingFromHash,
  pairingUrl,
  parseMessage,
  pendingSync,
  phoneSubset,
  randomToken,
  samePairing,
  SYNC_VERSION,
  unsentEntries,
} from "../sync";

const OLD = "2026-11-30T10:00:00.000Z";
const NEW = "2026-12-07T18:27:18.072Z";

function snap(at: string, stock: number): GlofoxSnapshot {
  return {
    schemaVersion: 1,
    capturedAt: at,
    products: [{ productId: "A", name: "5901783950764 OSHEE ZERO GRAPEFRUIT [k]", presentations: [{ presentationId: "1", name: "", stock, price: 6 }] }],
    sales: [{ orderId: "o1", productId: "A", presentationId: "1", qty: 1, soldAt: at }],
  };
}

function laptop(): ReportState {
  let r = ingestSnapshot(emptyReport(), snap(OLD, 9));
  r = ingestSnapshot(r, snap(NEW, 2));
  return recordPhysicalCount(r, { productId: "A", presentationId: "1", count: 3, snapshotSource: NEW });
}

describe("phoneSubset — wycinek dla telefonu", () => {
  it("bierze tylko najnowszy snapshot i spis tej sesji, bez sprzedaży", () => {
    const s = phoneSubset(laptop())!;
    expect(s.source).toBe(NEW);
    expect(new Set(s.ledger.map((e) => e.type))).toEqual(new Set(["SNAPSHOT", "PHYSICAL_COUNT"]));
    expect(s.ledger.every((e) => e.source === NEW)).toBe(true);
    expect(s.catalog.map((p) => p.productId)).toEqual(["A"]);
  });

  it("bez snapshotu nie ma czego wysłać", () => {
    expect(phoneSubset(emptyReport())).toBeNull();
  });
});

describe("hello → telefon → events → laptop", () => {
  it("telefon dolicza do spisu laptopa, laptop przyjmuje wpis idempotentnie", () => {
    const host = laptop();
    let phone = applyHello(emptyReport(), phoneSubset(host)!);
    expect(physicalCountMap(phone.ledger, NEW).get("A::1")).toBe(3);

    const acked = new Set(phone.ledger.map((e) => e.id));
    phone = addCount(phone, { productId: "A", presentationId: "1", add: 6, snapshotSource: NEW });
    phone = addUnmatched(phone, { code: "5901783951563", qty: 2, snapshotSource: NEW });
    const pending = pendingSync(phone, NEW, acked);
    expect(pending.events).toHaveLength(1);
    expect(pending.unmatched).toHaveLength(1);

    const once = applyRemote(host, pending);
    expect(once.added).toBe(2);
    expect(physicalCountMap(once.report.ledger, NEW).get("A::1")).toBe(9);
    const twice = applyRemote(once.report, pending);
    expect(twice.added).toBe(0);
    expect(twice.report).toBe(once.report);
  });

  it("wpis z telefonu nie rusza dostaw ani sprzedaży laptopa", () => {
    const host = recordDelivery(laptop(), { productId: "A", presentationId: "1", qty: 12, at: NEW });
    const before = host.ledger.filter((e) => e.type !== "PHYSICAL_COUNT").length;
    const phone = addCount(applyHello(emptyReport(), phoneSubset(host)!), { productId: "A", presentationId: "1", add: 1, snapshotSource: NEW });
    const after = applyRemote(host, pendingSync(phone, NEW, new Set())).report;
    expect(after.ledger.filter((e) => e.type !== "PHYSICAL_COUNT").length).toBe(before);
  });
});

describe("parseMessage — śmieci z sieci są ignorowane", () => {
  it("odrzuca złą wersję, typ i kształt", () => {
    expect(parseMessage(null)).toBeNull();
    expect(parseMessage({ type: "ack", v: 99, ids: [] })).toBeNull();
    expect(parseMessage({ type: "nope", v: SYNC_VERSION })).toBeNull();
    expect(parseMessage({ type: "events", v: SYNC_VERSION, events: [{}], unmatched: [] })).toBeNull();
    expect(parseMessage({ type: "ack", v: SYNC_VERSION, ids: ["a"] })).not.toBeNull();
  });

  it("„bye” (koniec sesji na laptopie) jest przyjmowane w wersji 1, w innej wersji — ignorowane", () => {
    expect(parseMessage({ type: "bye", v: SYNC_VERSION })).toEqual({ type: "bye", v: SYNC_VERSION });
    expect(parseMessage({ type: "bye", v: 2 })).toBeNull();
  });
});

describe("unsentEntries — kolejka telefonu do wysłania", () => {
  it("bierze niepotwierdzone wpisy ze WSZYSTKICH sesji, pomija potwierdzone i snapshot", () => {
    const host = laptop();
    let phone = applyHello(emptyReport(), phoneSubset(host)!);
    const acked = new Set(phone.ledger.map((e) => e.id));
    phone = addCount(phone, { productId: "A", presentationId: "1", add: 2, snapshotSource: OLD });
    phone = addCount(phone, { productId: "A", presentationId: "1", add: 6, snapshotSource: NEW });
    phone = addUnmatched(phone, { code: "5901783951563", qty: 1, snapshotSource: OLD });
    const all = unsentEntries(phone, acked);
    expect(all.events.map((e) => e.source).sort()).toEqual([NEW, OLD].sort());
    expect(all.unmatched).toHaveLength(1);
    // pendingSync widzi tylko bieżącą sesję — wpis ze starego snapshotu by utknął
    expect(pendingSync(phone, NEW, acked).events).toHaveLength(1);

    const done = new Set([...acked, ...all.events.map((e) => e.id), ...all.unmatched.map((u) => u.id)]);
    expect(unsentEntries(phone, done)).toEqual({ events: [], unmatched: [] });
  });

  it("samePairing porównuje id laptopa i sekret", () => {
    expect(samePairing({ hostId: "glofox-inw-a", secret: "x" }, { hostId: "glofox-inw-a", secret: "x" })).toBe(true);
    expect(samePairing({ hostId: "glofox-inw-a", secret: "x" }, { hostId: "glofox-inw-a", secret: "y" })).toBe(false);
    expect(samePairing(null, { hostId: "glofox-inw-a", secret: "x" })).toBe(false);
  });
});

describe("parowanie", () => {
  it("adres z kodu QR daje z powrotem id laptopa i sekret", () => {
    const p = { hostId: "glofox-inw-" + randomToken(), secret: randomToken() };
    const url = pairingUrl("https://arielkuzminski.github.io/glofox-inwentaryzacja/", p);
    expect(pairingFromHash(url)).toEqual(p);
    expect(pairingFromHash("#szybki-spis")).toBeNull();
    expect(pairingFromHash("#szybki-spis?pair=obcy-id.abc")).toBeNull();
  });

  it("token ma 128 bitów i tylko znaki bezpieczne w URL", () => {
    const t = randomToken();
    expect(t).toMatch(/^[a-z2-7]{26}$/);
    expect(randomToken()).not.toBe(t);
  });
});
