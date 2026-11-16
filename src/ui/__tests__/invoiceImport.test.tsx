// @vitest-environment jsdom
import { useState } from "react";
import { describe, it, expect, afterEach } from "vitest";
import { render, fireEvent, cleanup, within } from "@testing-library/react";
import { emptyReport, GlofoxSnapshot, ReportState } from "../../model/types";
import { ingestSnapshot } from "../../model/ledger";
import { DeliveriesView } from "../DeliveriesView";

afterEach(() => cleanup());

const snap: GlofoxSnapshot = {
  schemaVersion: 1,
  capturedAt: "2026-06-01T20:00:00.000Z",
  products: [
    { productId: "whey", name: "6PAK 80 WHEY PROTEIN 908G BANANA 5902811811392", presentations: [{ presentationId: "v1", name: "", stock: 5, price: 100 }] },
    { productId: "d3", name: "6PAK EL D3 2000 IU  90cap 5902811812566", presentations: [{ presentationId: "v2", name: "", stock: 7, price: 50 }] },
    { productId: "shaker", name: "SHAKER 6PAK BIAŁY", presentations: [{ presentationId: "v3", name: "", stock: 1, price: 30 }] },
  ],
  sales: [],
};

let latest: ReportState;
function Harness() {
  const [report, setReport] = useState(() => ingestSnapshot(emptyReport(), snap));
  latest = report;
  return <DeliveriesView report={report} update={(fn) => setReport(fn)} />;
}

const CSV = [
  "EAN;nazwa;ilość",
  ";6PAK 80 WHEY PROTEIN 908g BANANA;3",
  ";6PAK D3 2000 IU 90cap;2",
  ";SHAKER 6PAK;4",
  ";RĘKAWICZKI GLOVES XL;1",
].join("\n");

function load(c: ReturnType<typeof render>) {
  fireEvent.change(c.getByLabelText("Pozycje faktury"), { target: { value: CSV } });
  fireEvent.click(c.getByText("Wczytaj pozycje"));
}

describe("InvoiceImport w zakładce Dostawy", () => {
  it("renderuje tabelę z dopasowaniem i statusami", () => {
    const c = render(<Harness />);
    load(c);
    const rows = c.getAllByTestId("import-row");
    expect(rows).toHaveLength(4);
    expect(within(rows[0]).getByText("dopasowano")).toBeTruthy();
    expect(within(rows[1]).getByText("do potwierdzenia")).toBeTruthy();
    expect(within(rows[3]).getByText("nowy produkt")).toBeTruthy();
  });

  it("zmiana dopasowania w select potwierdza wiersz", () => {
    const c = render(<Harness />);
    load(c);
    const row = c.getAllByTestId("import-row")[3];
    fireEvent.change(within(row).getByLabelText("Szukaj dla wiersza 4"), { target: { value: "shaker" } });
    fireEvent.change(within(c.getAllByTestId("import-row")[3]).getByLabelText("Dopasowanie wiersza 4"), {
      target: { value: "shaker::v3" },
    });
    expect(within(c.getAllByTestId("import-row")[3]).getByText("dopasowano")).toBeTruthy();
  });

  it("zapis tworzy zdarzenia DELIVERY (source invoice, nr faktury) tylko dla gotowych wierszy", () => {
    const c = render(<Harness />);
    load(c);
    fireEvent.change(c.getByLabelText("Numer faktury"), { target: { value: "FS 363" } });
    // potwierdź ask (D3) i pomiń nowy produkt
    fireEvent.click(within(c.getAllByTestId("import-row")[1]).getByText("potwierdź"));
    fireEvent.click(within(c.getAllByTestId("import-row")[3]).getByText("pomiń"));
    // shaker jest „nowy" (brak high) — przełączamy na dopasowanie ręczne? zostaje nowy → nie zapisujemy
    fireEvent.click(c.getByText(/Zapisz dostawę/));
    const ev = latest.ledger.filter((e) => e.type === "DELIVERY");
    expect(ev.map((e) => [e.productId, e.qty]).sort()).toEqual([
      ["d3", 2],
      ["whey", 3],
    ]);
    for (const e of ev) {
      expect(e.source).toBe("invoice");
      expect(e.invoiceNo).toBe("FS 363");
      expect(e.note).toBe("FS 363");
    }
  });

  it("po zapisie pokazuje panel aktualizacji Glofoxa z było/dostawa/będzie i plikiem", () => {
    const c = render(<Harness />);
    load(c);
    fireEvent.click(c.getByText(/Zapisz dostawę/));
    const panel = c.getByTestId("delivery-update-panel");
    expect(within(panel).getByText("Pobierz plik aktualizacji (1)")).toBeTruthy();
    expect(within(panel).getByText("6PAK 80 WHEY PROTEIN 908G BANANA 5902811811392")).toBeTruthy();
    expect(within(panel).getByText("8")).toBeTruthy(); // 5 + 3
    expect(panel.textContent).toContain("Glofox ← stany");
  });

  it("opakowanie zbiorcze wymaga mnożnika przed zapisem", () => {
    const c = render(<Harness />);
    fireEvent.change(c.getByLabelText("Pozycje faktury"), {
      target: { value: '[{"name":"6PAK 80 WHEY PROTEIN 908g BANANA","qty":2,"unit":"Karton"}]' },
    });
    fireEvent.click(c.getByText("Wczytaj pozycje"));
    const save = c.getByText(/Zapisz dostawę/) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(c.getByLabelText("Mnożnik wiersza 1"), { target: { value: "12" } });
    expect((c.getByText(/Zapisz dostawę/) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(c.getByText(/Zapisz dostawę/));
    expect(latest.ledger.find((e) => e.type === "DELIVERY")?.qty).toBe(24);
  });
});
