// @vitest-environment jsdom
import { describe, it, expect, afterEach } from "vitest";
import { render, fireEvent, cleanup } from "@testing-library/react";
import { App } from "../../App";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

describe("App — zakładki kombajnu", () => {
  it("otwiera ustawienia klubu", () => {
    const { getByText, container } = render(<App />);

    fireEvent.click(getByText("Ustawienia"));

    expect(container.textContent).toContain("Ustawienia klubu");
  });

  it("otwiera daty ważności", () => {
    const { getByText, container } = render(<App />);

    fireEvent.click(getByText("Daty ważności"));

    expect(container.textContent).toContain("Krótkie daty ważności");
  });

  it("otwiera zamówienia", () => {
    const { getByText, container } = render(<App />);

    fireEvent.click(getByText("Zamówienia"));

    expect(container.textContent).toContain("Najpierw zaimportuj snapshot");
  });

  it("na laptopie nie ma linku przełączającego w szybki spis (zrywałby sesję z telefonem)", () => {
    const { queryByText, container } = render(<App />);
    expect(queryByText(/Szybki spis \(ten telefon\)/)).toBeNull();
    // dojście do szybkiego spisu zostaje tylko jako baner (CSS pokazuje go na wąskich ekranach)
    expect(container.querySelectorAll('a[href="#szybki-spis"]')).toHaveLength(1);
    expect(container.querySelector("a.qc-banner")).not.toBeNull();
  });
});
