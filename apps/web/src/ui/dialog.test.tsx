import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog } from "./dialog";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
const show = (uninvited: boolean) =>
  act(async () =>
    root.render(
      <Dialog open title="Frage" uninvited={uninvited} onClose={() => {}}>
        <button type="button">Antwort</button>
      </Dialog>,
    ),
  );

/** Drückt eine Taste im Dialog, `at` Millisekunden nach dem Öffnen; ob sie dort und am Fenster etwas bewirken darf. */
const press = (at: number, init: KeyboardEventInit) => {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  Object.defineProperty(event, "timeStamp", { value: 1_000 + at });
  const onWindow = vi.fn();
  window.addEventListener("keydown", onWindow);
  act(() => void document.querySelector("dialog")?.dispatchEvent(event));
  window.removeEventListener("keydown", onWindow);
  return !event.defaultPrevented && onWindow.mock.calls.length === 1;
};

describe("Dialog, der von selbst kommt", () => {
  beforeEach(() => {
    vi.spyOn(performance, "now").mockReturnValue(1_000);
    root = createRoot(document.createElement("div"));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.restoreAllMocks();
  });

  it("nimmt keine Taste an, solange jemand weitertippt, und danach jede", async () => {
    await show(true);
    // Eine Ziffer käme am Fenster als Taste für Kontext an (embed/bridge.tsx).
    expect(["2", "5", "Tab", "7", "Enter", "Escape"].map((key, n) => press(n * 400, { key }))).toEqual(
      Array(6).fill(false),
    );
    expect(press(2_000 + 701, { key: "Tab" })).toBe(true);
    expect(press(2_000 + 702, { key: "Enter" })).toBe(true);
  });

  it("hält ein Zeichen auch nach einer Pause für Tippen: Beim Abtippen sieht man zwischendurch aufs Blatt", async () => {
    await show(true);
    const typed = ["2", "5", "Tab", "2", "Tab", "7", "Enter"];
    expect(typed.map((key, n) => press(5_000 + n * 400, { key }))).toEqual(Array(7).fill(false));
  });

  it("nimmt den Fokus vom Knopf, sobald jemand weitertippt, auch wer langsam tippt", async () => {
    await show(true);
    const answer = document.querySelector("button");
    for (const key of ["7", "Backspace", "Delete"]) {
      answer?.focus();
      expect(press(5_000, { key })).toBe(false);
      expect(document.activeElement).toBe(document.querySelector("dialog"));
    }
    answer?.focus();
    expect(press(9_000, { key: "c", ctrlKey: true })).toBe(true);
    expect(document.activeElement).toBe(answer);
    expect(press(9_100, { key: "Tab" })).toBe(true);
  });

  it.each(["ctrlKey", "metaKey"])("hält Einfügen auch nach einer Pause für Tippen (%s)", async (modifier) => {
    await show(true);
    document.querySelector("button")?.focus();
    expect(press(5_000, { key: "v", [modifier]: true })).toBe(true);
    expect(document.activeElement).toBe(document.querySelector("dialog"));
    expect(press(5_200, { key: "Enter" })).toBe(false);
  });

  it("zählt Einfügen mit Strg+V zum Tippen, Funktions- und Umschalttasten nicht", async () => {
    await show(true);
    expect(press(400, { key: "v", ctrlKey: true })).toBe(true);
    expect(press(800, { key: "Tab" })).toBe(false);
    expect(press(1_000, { key: "F5" })).toBe(true);
    expect(press(1_400, { key: "Shift" })).toBe(true);
    expect(press(1_501, { key: "Tab", shiftKey: true })).toBe(true);
  });

  it("lässt Tastenkürzel durch und nimmt nach einem Klick sofort Tasten an", async () => {
    await show(true);
    expect(press(100, { key: "r", ctrlKey: true })).toBe(true);
    expect(press(200, { key: "Escape" })).toBe(false);
    act(
      () => void document.querySelector("button")?.dispatchEvent(new Event("pointerdown", { bubbles: true })),
    );
    expect(press(300, { key: "Escape" })).toBe(true);
  });

  it("schließt mit Escape auch für jemanden, der es schnell hintereinander drückt", async () => {
    await show(true);
    expect([0, 300, 600, 900].map((at) => press(at, { key: "Escape" }))).toEqual([false, false, false, true]);
  });

  it("gilt nicht für einen, den man selbst öffnet", async () => {
    await show(false);
    expect(press(0, { key: "Tab" })).toBe(true);
  });
});
