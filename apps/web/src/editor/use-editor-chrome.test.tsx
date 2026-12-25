import { createStore, initialCoreState } from "@schreibzeug/editor-core";
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type ChromeSource, useEditorChrome } from "./use-editor-chrome";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Das Warten beim Verlassen braucht einen Router; es hat eigene Tests (use-stay-while-waiting.test.tsx).
vi.mock("./use-left-out-text", () => ({ useLeftOutText: () => null }));
vi.mock("./use-stay-while-waiting", () => ({ useStayWhileWaiting: () => false }));

const host = document.createElement("div");
let root: Root;

const editor: ChromeSource = {
  store: createStore(initialCoreState),
  exportPdf: null,
  onShortcut: () => () => {},
  onContextMenu: () => () => {},
  insertImage: null,
  onImagesMissing: () => () => {},
  focus: () => {},
  search: { find: () => 0, end: () => {} },
};

const Probe = ({ readOnly, save }: { readOnly: boolean; save: () => Promise<boolean> }) => {
  useEditorChrome(editor, useRef<HTMLDivElement>(null), "Brief.docx", readOnly, save);
  return null;
};

/** Drückt Strg+S neben dem Dokument; ob der Browser danach noch die Seite speichern würde. */
const pressSave = () => {
  const event = new KeyboardEvent("keydown", { key: "s", code: "KeyS", ctrlKey: true, cancelable: true });
  window.dispatchEvent(event);
  return !event.defaultPrevented;
};

beforeEach(() => {
  root = createRoot(host);
});
afterEach(() => act(async () => root.unmount()));

describe("useEditorChrome, Strg+S", () => {
  it.each([
    { readOnly: false, saves: 1 },
    { readOnly: true, saves: 0 },
  ])("never leaves the key to the browser (readOnly: $readOnly)", async ({ readOnly, saves }) => {
    const save = vi.fn(async () => true);
    await act(async () => root.render(<Probe readOnly={readOnly} save={save} />));
    expect(pressSave()).toBe(false);
    expect(save).toHaveBeenCalledTimes(saves);
  });
});
