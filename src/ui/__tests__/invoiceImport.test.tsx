// @vitest-environment jsdom
import { useState } from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, fireEvent, cleanup, within } from "@testing-library/react";
import { emptyReport, GlofoxSnapshot, ReportState } from "../../model/types";
import { ingestSnapshot } from "../../model/ledger";
import { DeliveriesView } from "../DeliveriesView";

vi.mock("../../storage/file", async (orig) => ({
  ...(await orig<typeof import("../../storage/file")>()),
  downloadBlob: vi.fn(),
}));
vi.mock("../../storage/pdfText", async () => {
  const { readFileSync } = await import("node:fs");
  const fx = `${process.cwd()}/src/model/__tests__/fixtures/fs363.txt`;
  return {
    extractPdfText: vi.fn(
      async () => "Sprzedawca: Nabywca:\nTrec Nutrition Sp. z o.o.\nNIP: 9581602454\n" + readFileSync(fx, "utf8"),
    ),
  };
});
import { downloadBlob } from "../../storage/file";
import { extractPdfText } from "../../storage/pdfText";
import { invoiceBatchId } from "../../model/invoiceImport";

afterEach(() => {
  cleanup();
  vi.mocked(downloadBlob).mockClear();
});

const blobText = (b: Blob) =>
  new Promise<string>((res) => {
    const r = new FileReader();
    r.onload = () => res(String(r.result));
    r.readAsText(b);
  });

const snap: GlofoxSnapshot = {
  schemaVersion: 1,
  capturedAt: "2026-06-01T20:00:00.000Z",
  products: [
    { productId: "whey", name: "6PAK 80 WHEY PROTEIN 908G BANANA 5902811811392", presentations: [{ presentationId: "v1", name: "", stock: 5, price: 100 }] },
    { productId: "d3", name: "6PAK EL D3 2000 IU  90cap 5902811812566", presentations: [{ presentationId: "v2", name: "", stock: 7, price: 50 }] },
    { productId: "two", name: "DWUWARIANTOWY 5901111111111", presentations: [
      { presentationId: "a", name: "S", stock: 1, price: 5 },
      { presentationId: "b", name: "M", stock: 1, price: 5 },
    ] },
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
    // #10: mnożnik nie potwierdza dopasowania — to osobny krok
    expect((c.getByText(/Zapisz dostawę/) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(within(c.getAllByTestId("import-row")[0]).getByText("potwierdź"));
    expect((c.getByText(/Zapisz dostawę/) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(c.getByText(/Zapisz dostawę/));
    expect(latest.ledger.find((e) => e.type === "DELIVERY")?.qty).toBe(24);
  });
});

describe("nowe produkty, pobieranie pliku, partie, PDF", () => {
  const NEW_CSV = "5902811800123;NOWY SHAKER 6PAK;4";

  function loadNew(c: ReturnType<typeof render>, csv = NEW_CSV) {
    fireEvent.change(c.getByLabelText("Pozycje faktury"), { target: { value: csv } });
    fireEvent.click(c.getByText("Wczytaj pozycje"));
  }

  it("wiersz 'nowy produkt' ma formularz: nazwa z EAN, cena wymagana, VAT; bez ceny zapis zablokowany", () => {
    const c = render(<Harness />);
    loadNew(c);
    expect((c.getByLabelText("Nazwa nowego produktu 1") as HTMLInputElement).value).toBe(
      "5902811800123 NOWY SHAKER 6PAK",
    );
    expect((c.getByText(/Zapisz dostawę/) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(c.getByLabelText("Cena sprzedaży 1"), { target: { value: "39.99" } });
    expect((c.getByText(/Zapisz dostawę/) as HTMLButtonElement).disabled).toBe(true); // brak VAT
    fireEvent.change(c.getByLabelText("Stawka VAT 1"), { target: { value: "23" } });
    expect((c.getByText(/Zapisz dostawę/) as HTMLButtonElement).disabled).toBe(false);
  });

  it("nowy produkt nie tworzy DELIVERY, trafia do tabeli nowych produktów i pliku (jeden batchId)", async () => {
    const c = render(<Harness />);
    fireEvent.change(c.getByLabelText("Pozycje faktury"), {
      target: { value: ";6PAK 80 WHEY PROTEIN 908g BANANA;3\n" + NEW_CSV },
    });
    fireEvent.click(c.getByText("Wczytaj pozycje"));
    fireEvent.change(c.getByLabelText("Cena sprzedaży 2"), { target: { value: "39.99" } });
    fireEvent.change(c.getByLabelText("Stawka VAT 2"), { target: { value: "23" } });
    fireEvent.click(c.getByText(/Zapisz dostawę/));
    expect(latest.ledger.filter((e) => e.type === "DELIVERY")).toHaveLength(1);
    const tbl = c.getByTestId("new-products-table");
    expect(within(tbl).getByText("5902811800123 NOWY SHAKER 6PAK")).toBeTruthy();
    expect(c.getByText("Nowe produkty (zostaną założone w Glofoxie)")).toBeTruthy();

    fireEvent.click(c.getByText("Pobierz plik aktualizacji (2)"));
    const calls = vi.mocked(downloadBlob).mock.calls;
    expect(calls).toHaveLength(1);
    const file = JSON.parse(await blobText(calls[0][1]));
    expect(file.kind).toBe("glofox-stock-update");
    expect(file.schemaVersion).toBe(2);
    expect(file.batchId).toMatch(/^dostawa-/);
    expect(file.items).toEqual([expect.objectContaining({ productId: "whey", delta: 3, was: 5, will: 8 })]);
    expect(file.newProducts).toEqual([
      { name: "5902811800123 NOWY SHAKER 6PAK", ean: "5902811800123", price: 39.99, stock: 4, vatRate: 23 },
    ]);
  });

  it("ostrzega o duplikacie i wymaga potwierdzenia", () => {
    const c = render(<Harness />);
    loadNew(c, "5902811811392;INNA NAZWA;2"); // EAN whey już w katalogu → wiersz dopasowany; wymuszamy 'nowy'
    fireEvent.click(within(c.getAllByTestId("import-row")[0]).getByText("nowy"));
    fireEvent.change(c.getByLabelText("Cena sprzedaży 1"), { target: { value: "10" } });
    fireEvent.change(c.getByLabelText("Stawka VAT 1"), { target: { value: "8" } });
    expect(c.getByText(/jest już w katalogu/)).toBeTruthy();
    expect((c.getByText(/Zapisz dostawę/) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(c.getByLabelText("Potwierdzam brak duplikatu 1"));
    expect((c.getByText(/Zapisz dostawę/) as HTMLButtonElement).disabled).toBe(false);
  });

  it("partie z datą ważności: liczba przy wierszu, zapis tworzy ExpiryBatch tylko dla pewnego dopasowania", () => {
    const c = render(<Harness />);
    const json = JSON.stringify([
      { name: "6PAK 80 WHEY PROTEIN 908g BANANA", qty: 3, batches: [{ batch: "L1", expiry: "2027-05-01", qty: 3 }] },
      { name: "6PAK D3 2000 IU 90cap", qty: 2, batches: [{ batch: "L2", expiry: "2027-06-01", qty: 2 }] },
    ]);
    fireEvent.change(c.getByLabelText("Pozycje faktury"), { target: { value: json } });
    fireEvent.click(c.getByText("Wczytaj pozycje"));
    expect(c.getAllByText("partie z datą ważności: 1")).toHaveLength(2);
    fireEvent.click(c.getByText(/Zapisz dostawę/)); // D3 (ask) niepotwierdzony → bez partii
    expect(latest.expiryBatches).toHaveLength(1);
    expect(latest.expiryBatches[0]).toMatchObject({ productId: "whey", expiryDate: "2027-05-01", qty: 3 });
  });

  it("plik PDF: tekst → parser → adapter → tabela z nagłówkiem faktury", async () => {
    const c = render(<Harness />);
    const file = new File([new Uint8Array([1, 2, 3])], "fs363.pdf", { type: "application/pdf" });
    fireEvent.change(c.getByLabelText("Plik z pozycjami"), { target: { files: [file] } });
    await vi.waitFor(() => expect(c.getAllByTestId("import-row")).toHaveLength(25));
    expect((c.getByLabelText("Numer faktury") as HTMLInputElement).value).toContain("363");
  });
});

describe("poprawki z przeglądu (#9–#16)", () => {
  const INV = '{"invoiceNo":"FS 77","supplier":"Trec","lines":[{"name":"6PAK 80 WHEY PROTEIN 908g BANANA","qty":3}]}';
  function loadInv(c: ReturnType<typeof render>, json = INV) {
    fireEvent.change(c.getByLabelText("Pozycje faktury"), { target: { value: json } });
    fireEvent.click(c.getByText("Wczytaj pozycje"));
  }
  const saveBtn = (c: ReturnType<typeof render>) => c.getByText(/Zapisz dostawę/) as HTMLButtonElement;

  it("#12 pusta data → komunikat i blokada zamiast RangeError", () => {
    const c = render(<Harness />);
    loadInv(c);
    fireEvent.change(c.getByLabelText("Data przyjęcia"), { target: { value: "" } });
    expect(c.getByText(/Podaj poprawną datę/)).toBeTruthy();
    expect(saveBtn(c).disabled).toBe(true);
  });

  it("data faktury z pliku nie nadpisuje daty przyjęcia — pokazana obok jako informacja", () => {
    const c = render(<Harness />);
    loadInv(c);
    const field = c.getByLabelText("Data przyjęcia") as HTMLInputElement;
    const d = new Date();
    const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    expect(field.value).toBe(today);
    fireEvent.change(field, { target: { value: "2026-06-10" } });
    loadInv(c, '{"invoiceNo":"FS 78","supplier":"Trec","issueDate":"2026-06-03","lines":[{"name":"6PAK 80 WHEY PROTEIN 908g BANANA","qty":3}]}');
    expect((c.getByLabelText("Data przyjęcia") as HTMLInputElement).value).toBe("2026-06-10");
    expect(c.getByTestId("invoice-date").textContent).toBe("data faktury: 2026-06-03");
  });

  it("#13 podpowiedź o dacie przyjęcia i ostrzeżenie dla daty sprzed snapshotu", () => {
    const c = render(<Harness />);
    loadInv(c);
    expect(c.getByText(/data przyjęcia towaru/)).toBeTruthy();
    expect(c.queryByText(/sprzed ostatniego snapshotu \(/)).toBeNull();
    fireEvent.change(c.getByLabelText("Data przyjęcia"), { target: { value: "2026-05-01" } });
    expect(c.getByText(/sprzed ostatniego snapshotu \(2026-06-01\)/)).toBeTruthy();
  });

  it("#9 ta sama faktura drugi raz wymaga świadomego potwierdzenia", () => {
    const c = render(<Harness />);
    loadInv(c);
    fireEvent.click(saveBtn(c));
    expect(latest.ledger.filter((e) => e.type === "DELIVERY")).toHaveLength(1);
    loadInv(c);
    expect(c.getByText(/była już wpisana dnia/)).toBeTruthy();
    expect(saveBtn(c).disabled).toBe(true);
    fireEvent.click(c.getByLabelText("Wpisz drugi raz tę fakturę"));
    expect(saveBtn(c).disabled).toBe(false);
    fireEvent.click(saveBtn(c));
    expect(latest.ledger.filter((e) => e.type === "DELIVERY")).toHaveLength(2);
  });

  it("#9 batchId deterministyczny i plik odtwarzalny z historii dostaw", async () => {
    const c = render(<Harness />);
    loadInv(c);
    fireEvent.click(saveBtn(c));
    fireEvent.click(c.getByText(/Pobierz plik aktualizacji \(1\)/));
    const first = JSON.parse(await blobText(vi.mocked(downloadBlob).mock.calls[0][1]));
    expect(first.batchId).toBe(invoiceBatchId("Trec", "FS 77", [{ productId: "whey", presentationId: "v1", qty: 3 }]));
    // panel znika po zmianie zakładki/odświeżeniu — plik odtwarzamy z historii dostaw (nowy stan ledgera)
    cleanup();
    const c3 = render(<Harness />);
    loadInv(c3);
    fireEvent.click(saveBtn(c3));
    fireEvent.click(c3.getByText(/Pobierz plik aktualizacji dla faktury FS 77/));
    const calls = vi.mocked(downloadBlob).mock.calls;
    const again = JSON.parse(await blobText(calls[calls.length - 1][1]));
    expect(again.batchId).toBe(first.batchId);
    expect(again.items[0]).toMatchObject({ productId: "whey", delta: 3 });
  });

  it("#16 ostrzeżenia parsera blokują zapis do zaznaczenia 'rozumiem'", async () => {
    const { readFileSync } = await import("node:fs");
    const bad =
      "Sprzedawca: Nabywca:\nTrec Nutrition Sp. z o.o.\nNIP: 9581602454\n" +
      readFileSync(`${process.cwd()}/src/model/__tests__/fixtures/fs363.txt`, "utf8").replace("Razem: 1 327,46", "Razem: 1 327,47");
    vi.mocked(extractPdfText).mockResolvedValueOnce(bad);
    const c = render(<Harness />);
    const file = new File([new Uint8Array([1])], "fs363.pdf", { type: "application/pdf" });
    fireEvent.change(c.getByLabelText("Plik z pozycjami"), { target: { files: [file] } });
    await vi.waitFor(() => expect(c.getByTestId("parser-warnings")).toBeTruthy());
    // potwierdź pewne wiersze: jest co najmniej jeden 'dopasowano'
    expect(saveBtn(c).disabled).toBe(true);
    fireEvent.click(c.getByLabelText("Rozumiem ostrzeżenia, zapisz mimo to"));
    expect(saveBtn(c).disabled).toBe(false);
  });

  it("#11 kilka wariantów o równym score → wiersz do potwierdzenia", () => {
    const c = render(<Harness />);
    loadInv(c, '[{"name":"6PAK 80 WHEY PROTEIN 908g BANANA","qty":1}]');
    expect(within(c.getAllByTestId("import-row")[0]).getByText("dopasowano")).toBeTruthy();
  });

  it("A: jeden batchId na zapis, drugi zapis tej samej faktury = #2; plik per batchId", async () => {
    const c = render(<Harness />);
    loadInv(c);
    fireEvent.click(saveBtn(c));
    const ids1 = new Set(latest.ledger.filter((e) => e.type === "DELIVERY").map((e) => e.batchId));
    expect(ids1.size).toBe(1);
    loadInv(c);
    fireEvent.click(c.getByLabelText("Wpisz drugi raz tę fakturę"));
    fireEvent.click(saveBtn(c));
    const ids = [...new Set(latest.ledger.filter((e) => e.type === "DELIVERY").map((e) => e.batchId))];
    expect(ids).toHaveLength(2);
    expect(ids[1]).toBe(ids[0] + "#2");
    const buttons = c.getAllByText(/Pobierz plik aktualizacji dla faktury FS 77/);
    expect(buttons).toHaveLength(2);
    fireEvent.click(buttons.find((b) => /#2/.test(b.textContent ?? ""))!);
    const calls = vi.mocked(downloadBlob).mock.calls;
    const f = JSON.parse(await blobText(calls[calls.length - 1][1]));
    expect(f.batchId).toBe(ids[1]);
    expect(f.invoiceNo).toBe("FS 77");
    expect(f.supplier).toBe("Trec");
    expect(f.items[0].delta).toBe(3); // tylko ten zapis, nie suma obu
  });

  it("B: cofnięcie dostawy tworzy korektę z batchId/voidsEventId; plik odejmuje cofnięte; cała partia cofnięta = brak przycisku", async () => {
    vi.stubGlobal("confirm", () => true);
    const c = render(<Harness />);
    loadInv(c, JSON.stringify({ invoiceNo: "FS 80", supplier: "Trec", lines: [
      { name: "6PAK 80 WHEY PROTEIN 908g BANANA", qty: 3 },
      { name: "SHAKER 6PAK BIAŁY", qty: 2 },
    ] }));
    fireEvent.click(saveBtn(c));
    const del = latest.ledger.filter((e) => e.type === "DELIVERY");
    expect(del).toHaveLength(2);
    fireEvent.click(c.getAllByText("cofnij")[0]);
    const adj = latest.ledger.filter((e) => e.type === "ADJUSTMENT");
    expect(adj).toHaveLength(1);
    expect(adj[0]).toMatchObject({ batchId: del[0].batchId, invoiceNo: "FS 80", supplier: "Trec" });
    expect([del[0].id, del[1].id]).toContain(adj[0].voidsEventId);
    fireEvent.click(c.getByText(/Pobierz plik aktualizacji dla faktury FS 80/));
    const calls = vi.mocked(downloadBlob).mock.calls;
    const f = JSON.parse(await blobText(calls[calls.length - 1][1]));
    expect(f.items).toHaveLength(1);
    // druga dostawa tej partii: cofnięta pozycja nie ma już przycisku „cofnij" (nie cofniesz dwa razy)
    expect(c.getAllByText("cofnij")).toHaveLength(1);
    expect(c.getByText("cofnięta")).toBeTruthy();
    fireEvent.click(c.getAllByText("cofnij")[0]);
    expect(c.queryByText(/Pobierz plik aktualizacji dla faktury FS 80/)).toBeNull();
    vi.unstubAllGlobals();
  });

  it("E/#8: remis wariantów — brak 'potwierdź', wybór z selecta ustawia dopasowanie i gasi ostrzeżenie", () => {
    const c = render(<Harness />);
    loadInv(c, '[{"name":"DWUWARIANTOWY","qty":1}]');
    const row = c.getAllByTestId("import-row")[0];
    expect(within(row).getByText("do potwierdzenia")).toBeTruthy();
    expect(within(row).queryByText("potwierdź")).toBeNull();
    expect(within(row).getByText(/kilka wariantów/)).toBeTruthy();
    expect((within(row).getByLabelText("Dopasowanie wiersza 1") as HTMLSelectElement).value).toBe("");
    fireEvent.change(within(row).getByLabelText("Dopasowanie wiersza 1"), { target: { value: "two::b" } });
    const after = c.getAllByTestId("import-row")[0];
    expect(within(after).getByText("dopasowano")).toBeTruthy();
    expect(within(after).queryByText(/kilka wariantów/)).toBeNull();
  });
});
