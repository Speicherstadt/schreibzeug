import { describe, expect, it } from "vitest";
import { checkWithKeys } from "../src/pdf-check-boxes";

const TYPES = { text: 27, radiobutton: 28, checkbox: 29 };

/** Drückt eine Taste im Eingabefeld der Engine, während dieses Feld aktiv ist. */
const press = (type: number | null, init: KeyboardEventInit, inEngine = true) => {
  document.body.innerHTML = "<textarea></textarea><input>";
  const input = document.querySelector("textarea") as HTMLElement;
  const field = type === null ? null : { GetType: () => type };
  const clicked: unknown[] = [];
  const doc = { activeForm: field, OnMouseUpField: (active: unknown) => clicked.push(active) };
  const stop = new AbortController();
  const win = {
    AscPDF: { FIELD_TYPES: TYPES },
    addEventListener: (type: string, listener: EventListener, capture: boolean) =>
      window.addEventListener(type, listener, { capture, signal: stop.signal }),
  };
  checkWithKeys(win as never, { getPDFDoc: () => doc, getFocusElement: () => input } as never);
  let reachesEngine = false;
  input.addEventListener("keydown", () => {
    reachesEngine = true;
  });
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  (inEngine ? input : (document.querySelector("input") as HTMLElement)).dispatchEvent(event);
  stop.abort();
  return { clicks: clicked.length, prevented: event.defaultPrevented, reachesEngine };
};

const TAKEN = { clicks: 1, prevented: true, reachesEngine: false };
const LEFT = { clicks: 0, prevented: false, reachesEngine: true };

describe("checkWithKeys", () => {
  it("clicks a check box or an option with Space and Enter, instead of the engine", () => {
    for (const type of [TYPES.checkbox, TYPES.radiobutton])
      for (const key of [" ", "Enter"]) expect(press(type, { key })).toEqual(TAKEN);
  });

  it("does not click again while the key is held down", () => {
    expect(press(TYPES.checkbox, { key: " ", repeat: true })).toEqual({ ...TAKEN, clicks: 0 });
  });

  it("leaves other fields, other keys and shortcuts to the engine", () => {
    expect(press(TYPES.text, { key: " " })).toEqual(LEFT);
    expect(press(null, { key: " " })).toEqual(LEFT);
    expect(press(TYPES.checkbox, { key: "a" })).toEqual(LEFT);
    expect(press(TYPES.checkbox, { key: "Enter", ctrlKey: true })).toEqual(LEFT);
  });

  it("leaves keys outside the document alone", () => {
    expect(press(TYPES.checkbox, { key: " " }, false)).toMatchObject({ clicks: 0, prevented: false });
  });
});
