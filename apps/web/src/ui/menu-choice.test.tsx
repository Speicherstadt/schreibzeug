import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { MenuList } from "./menu";
import { choiceOf } from "./menu-choice";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const entry = (label: string, checked?: boolean) => ({
  label,
  onSelect: () => {},
  ...(checked === undefined ? {} : { checked }),
});

describe("MenuList", () => {
  it("tells one of a choice from a switch and an action", async () => {
    const host = document.createElement("div");
    const root = createRoot(host);
    const groups = [
      choiceOf("Ausrichtung", [entry("Links", true), entry("Rechts", false)]),
      [entry("Fett", true), entry("Schließen")],
    ];
    await act(async () => root.render(<MenuList label="Format" groups={groups} onDone={() => {}} />));
    const facts = [...host.querySelectorAll("button")].map((button) => [
      button.textContent,
      button.getAttribute("role"),
      button.getAttribute("aria-checked"),
      button.closest('[role="group"]')?.getAttribute("aria-label") ?? null,
    ]);
    expect(facts).toEqual([
      ["Links", "menuitemradio", "true", "Ausrichtung"],
      ["Rechts", "menuitemradio", "false", "Ausrichtung"],
      ["Fett", "menuitemcheckbox", "true", null],
      ["Schließen", "menuitem", null, null],
    ]);
    await act(async () => root.unmount());
  });
});
