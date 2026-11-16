// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import type { Product } from "../../model/types";
import { VatAuditView } from "../VatAuditView";

afterEach(() => cleanup());
const prod = (id: string, name: string, extra: Partial<Product> = {}): Product => ({
  productId: id, name, presentations: [], ...extra,
});

describe("VatAuditView", () => {
  it("pusty katalog renderuje się bez błędów", () => {
    const { container } = render(<VatAuditView catalog={[]} />);
    expect(container.textContent).toContain("Audyt VAT");
  });

  it("pokazuje produkty bez VAT, rozkład stawek i licznik braku danych", () => {
    const { container } = render(
      <VatAuditView
        catalog={[
          prod("1", "Cola 5900000000011", { vatRate: 23, vatName: "VAT 23%" }),
          prod("2", "Baton 5900000000028", { vatRate: 8, vatName: "VAT 8%" }),
          prod("3", "Bezvatowy 5900000000035", { vatRate: null, vatName: null }),
          prod("4", "Stary 5900000000042"),
          prod("5", "Kaucja plastik", { vatRate: null, vatName: null }),
        ]}
      />,
    );
    const t = container.textContent ?? "";
    expect(t).toContain("Produkty bez VAT");
    expect(t).toContain("Bezvatowy");
    expect(t).not.toContain("Stary 5900000000042");
    expect(t).toContain("23%");
    expect(t).toContain("8%");
    expect(t).toMatch(/brak danych o VAT.*1/);
    expect(t).toContain("pobierz świeży snapshot");
    expect(t).toMatch(/wyjątk/i);
  });

  it("gdy wszystko ma VAT, mówi że nie ma produktów bez VAT", () => {
    const { container } = render(
      <VatAuditView catalog={[prod("1", "Cola", { vatRate: 23, vatName: "VAT 23%" })]} />,
    );
    expect(container.textContent).toContain("Brak produktów bez VAT");
  });

  it("pokazuje licznik stawek z wcześniejszego snapshotu (vatStale)", () => {
    const { container } = render(
      <VatAuditView
        catalog={[
          prod("1", "Cola", { vatRate: 23, vatName: "VAT 23%", vatStale: true }),
          prod("2", "Fanta", { vatRate: 23, vatName: "VAT 23%", vatStale: true }),
          prod("3", "Sprite", { vatRate: 8, vatName: "VAT 8%" }),
        ]}
      />,
    );
    expect(container.textContent).toContain("stawka z wcześniejszego snapshotu (vatStale): 2");
  });

  it("bez vatStale nie pokazuje licznika", () => {
    const { container } = render(<VatAuditView catalog={[prod("1", "Cola", { vatRate: 23, vatName: "VAT 23%" })]} />);
    expect(container.textContent).not.toContain("vatStale");
  });
});
