import { describe, expect, it } from "vitest";
import { type DocumentFormat, listenForShortcuts } from "../src/document";
import type { EngineWindow } from "../src/engine-types";
import type { AppShortcut } from "../src/view";

const setup = (format: DocumentFormat) => {
  const target = new EventTarget();
  const seen: AppShortcut[] = [];
  const listening = listenForShortcuts(target as unknown as EngineWindow, format);
  listening.add((shortcut) => seen.push(shortcut));
  const press = (
    key: string,
    fields: { shiftKey?: boolean; code?: string; ctrlKey?: boolean; metaKey?: boolean } = {},
  ) => {
    const event = Object.assign(new Event("keydown", { cancelable: true }), {
      key,
      ctrlKey: true,
      metaKey: false,
      altKey: false,
      shiftKey: false,
      ...fields,
    });
    target.dispatchEvent(event);
    return event;
  };
  return { seen, press, stop: listening.stop };
};

describe("listenForShortcuts", () => {
  it("takes the zoom keys and keeps them from the engine in a text document", () => {
    const { seen, press } = setup("docx");
    expect(press("0").defaultPrevented).toBe(true);
    expect(press("-").defaultPrevented).toBe(true);
    expect(press("+", { shiftKey: true }).defaultPrevented).toBe(true);
    expect(seen).toEqual(["zoomReset", "zoomOut", "zoomIn"]);
  });

  it("leaves Strg+Umschalt+- (Word's protected hyphen) to the engine in a text document, also with Cmd", () => {
    const { seen, press } = setup("docx");
    for (const event of [
      press("_", { shiftKey: true, code: "Minus" }),
      press("-", { shiftKey: true, code: "Minus" }),
      press("_", { shiftKey: true, code: "Minus", ctrlKey: false, metaKey: true }),
      press("_", { shiftKey: true, code: "Slash" }),
    ])
      expect(event.defaultPrevented).toBe(false);
    expect(seen).toEqual([]);
  });

  it("leaves Strg+Num- (en dash in Word, zoom out in sheets) to the engine in documents and sheets", () => {
    for (const format of ["docx", "xlsx"] as const) {
      const { seen, press } = setup(format);
      expect(press("-", { code: "NumpadSubtract" }).defaultPrevented).toBe(false);
      expect(seen).toEqual([]);
    }
  });

  it("zooms out with Strg+Num- (also with Umschalt) in presentations and PDFs, where the engine has no key", () => {
    for (const format of ["pptx", "pdf"] as const) {
      const { seen, press } = setup(format);
      expect(press("-", { code: "NumpadSubtract" }).defaultPrevented).toBe(true);
      expect(press("-", { code: "NumpadSubtract", shiftKey: true }).defaultPrevented).toBe(true);
      expect(seen).toEqual(["zoomOut", "zoomOut"]);
    }
  });

  it("zooms on the keys of a German layout and not on ß or ´", () => {
    const { seen, press } = setup("docx");
    expect(press("+", { code: "BracketRight" }).defaultPrevented).toBe(true);
    expect(press("-", { code: "Slash" }).defaultPrevented).toBe(true);
    expect(press("ß", { code: "Minus" }).defaultPrevented).toBe(false);
    expect(press("Dead", { code: "Equal" }).defaultPrevented).toBe(false);
    expect(seen).toEqual(["zoomIn", "zoomOut"]);
  });

  it("leaves Strg+0, Strg+- and every zoom key with Shift to the sheet's engine", () => {
    const { seen, press } = setup("xlsx");
    for (const event of [
      press("0"),
      press("-"),
      press("=", { shiftKey: true, code: "Equal" }),
      press("-", { shiftKey: true }),
    ])
      expect(event.defaultPrevented).toBe(false);
    expect(seen).toEqual([]);
  });

  it("still takes Strg+= and the other app shortcuts in the sheet", () => {
    const { seen, press } = setup("xlsx");
    expect(press("=", { code: "Equal" }).defaultPrevented).toBe(true);
    expect(press("f").defaultPrevented).toBe(true);
    expect(seen).toEqual(["zoomIn", "find"]);
  });

  it("stops listening when removed", () => {
    const { seen, press, stop } = setup("docx");
    stop();
    expect(press("0").defaultPrevented).toBe(false);
    expect(seen).toEqual([]);
  });
});
