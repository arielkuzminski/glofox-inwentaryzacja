// @vitest-environment jsdom
import { useState } from "react";
import { describe, it, expect, afterEach } from "vitest";
import { render, fireEvent, cleanup, act } from "@testing-library/react";
import { emptyReport, GlofoxSnapshot, ReportState } from "../../model/types";
import { ingestSnapshot, physicalCountMap } from "../../model/ledger";
import { unmatchedTotals } from "../../model/quickCount";
import { QuickCountView } from "../QuickCountView";

afterEach(() => cleanup());

const SRC = "2026-12-07T18:27:18.072Z";

function snap(): GlofoxSnapshot {
  return {
    schemaVersion: 1,
    capturedAt: SRC,
    products: [
      { productId: "A", name: "5901783950764 OSHEE ZERO GRAPEFRUIT 750 ml [k]", presentations: [{ presentationId: "1", name: "", stock: 2, price: 6 }] },
    ],
    sales: [],
  };
}

/** Atrapa aparatu: test „skanuje” przez emit(kod), tylko gdy skaner jest aktywny. */
let emit: (code: string) => void = () => {};
function FakeScanner({ active, onCode }: { active: boolean; onCode: (c: string) => void }) {
  emit = (c) => {
    if (active) onCode(c);
  };
  return <div data-testid="camera" />;
}

let latest: ReportState;
function Harness() {
  const [report, setReport] = useState<ReportState>(() => ingestSnapshot(emptyReport(), snap()));
  latest = report;
  return (
    <QuickCountView
      report={report}
      update={(fn) => setReport(fn)}
      replace={setReport}
      onExit={() => {}}
      scanner={FakeScanner}
    />
  );
}

function type(getByText: (t: string) => HTMLElement, digits: string) {
  for (const d of digits) fireEvent.click(getByText(d));
}

describe("Szybki spis — skan, liczba, Kolejny", () => {
  it("pokazuje produkt ze stanem i zapisuje policzoną ilość", () => {
    const { getByText, getByTestId } = render(<Harness />);
    fireEvent.click(getByText("📷 Skanuj"));
    act(() => emit("5901783950764"));
    expect(getByText("OSHEE ZERO GRAPEFRUIT 750 ml [k]")).toBeTruthy();
    expect(getByTestId("qc-stock").textContent).toBe("2");
    type(getByText, "6");
    fireEvent.click(getByText("Kolejny →"));
    expect(physicalCountMap(latest.ledger, SRC).get("A::1")).toBe(6);
    expect(getByTestId("camera")).toBeTruthy();
  });

  it("drugi skan dolicza, a „Popraw” zastępuje ostatnią liczbę", () => {
    const { getByText } = render(<Harness />);
    fireEvent.click(getByText("📷 Skanuj"));
    act(() => emit("5901783950764"));
    type(getByText, "6");
    fireEvent.click(getByText("Kolejny →"));
    act(() => emit("5901783950764"));
    expect(getByText("Już policzone")).toBeTruthy();
    type(getByText, "4");
    fireEvent.click(getByText("Kolejny →"));
    expect(physicalCountMap(latest.ledger, SRC).get("A::1")).toBe(10);

    fireEvent.click(getByText("Popraw"));
    fireEvent.click(getByText("⌫"));
    type(getByText, "5");
    fireEvent.click(getByText("Kolejny →"));
    expect(physicalCountMap(latest.ledger, SRC).get("A::1")).toBe(11);
  });

  it("Anuluj niczego nie zapisuje", () => {
    const { getByText } = render(<Harness />);
    fireEvent.click(getByText("📷 Skanuj"));
    act(() => emit("5901783950764"));
    type(getByText, "9");
    fireEvent.click(getByText("Anuluj"));
    expect(physicalCountMap(latest.ledger, SRC).has("A::1")).toBe(false);
  });

  it("nieznany kod trafia na osobną listę", () => {
    const { getByText } = render(<Harness />);
    fireEvent.click(getByText("📷 Skanuj"));
    act(() => emit("5901783951563"));
    expect(getByText("Nie ma w Glofoxie")).toBeTruthy();
    type(getByText, "12");
    fireEvent.click(getByText("Kolejny →"));
    expect(unmatchedTotals(latest, SRC)).toEqual([{ code: "5901783951563", qty: 12 }]);
  });

  it("komunikat z wyszukiwania znika po powrocie na ekran startowy", () => {
    const { getByText, getByLabelText, queryByText } = render(<Harness />);
    fireEvent.click(getByText("📷 Skanuj"));
    fireEvent.change(getByLabelText("Kod albo nazwa"), { target: { value: "xyz" } });
    fireEvent.click(getByText("Szukaj"));
    expect(getByText("Nic nie pasuje do „xyz”.")).toBeTruthy();
    expect(queryByText("Popraw")).toBeNull();
    fireEvent.click(getByText("Koniec skanowania"));
    expect(queryByText(/Nic nie pasuje/)).toBeNull();
  });

  it("bez snapshotu prosi o wgranie pliku", () => {
    const { getByText } = render(
      <QuickCountView report={emptyReport()} update={() => {}} replace={() => {}} onExit={() => {}} scanner={FakeScanner} />,
    );
    expect(getByText("Wgraj snapshot")).toBeTruthy();
  });
});
