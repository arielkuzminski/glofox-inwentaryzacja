// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import type { Product } from "../../model/types";
import { CatalogCheckView } from "../CatalogCheckView";

afterEach(() => cleanup());

const prod = (id: string, name: string): Product => ({
  productId: id,
  name,
  presentations: [],
});

describe("CatalogCheckView", () => {
  it("dla pustego katalogu renderuje się bez błędów i mówi, że nie ma uwag", () => {
    const { container } = render(<CatalogCheckView catalog={[]} />);
    expect(container.textContent).toContain("Katalog — kontrola");
    expect(container.textContent).toContain("Brak uwag");
  });

  it("pokazuje duplikaty, konwencje i podejrzane", () => {
    const { container } = render(
      <CatalogCheckView
        catalog={[
          prod("1", "5900617013064 Baton"),
          prod("2", "Baton orzechowy 5900617013064"),
          prod("3", "5900000000011 Cola"),
          prod("4", "LLNUTRITION SHAKER 600ML 5900000000028"),
        ]}
      />,
    );
    const t = container.textContent ?? "";
    expect(t).toContain("Duplikaty");
    expect(t).toContain("Konwencje");
    expect(t).toContain("Podejrzane");
    expect(t).toContain("Baton orzechowy");
    expect(t).toContain("LLNUTRITION");
  });
});
