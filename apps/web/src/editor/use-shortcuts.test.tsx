import type { AppShortcut } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ShortcutSource, useShortcuts } from "./use-shortcuts";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const source = (): ShortcutSource & { stopped: ReturnType<typeof vi.fn> } => {
  const stopped = vi.fn();
  return { onShortcut: () => stopped, stopped };
};

const Harness = ({
  editor,
  handlers,
}: {
  editor: ShortcutSource;
  handlers: Partial<Record<AppShortcut, () => void>>;
}) => {
  useShortcuts(editor, handlers);
  return null;
};

let root: Root | null = null;
const mount = async (editor: ShortcutSource, handlers: Partial<Record<AppShortcut, () => void>> = {}) => {
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await act(async () => root?.render(<Harness editor={editor} handlers={handlers} />));
};
const unmount = async () => act(async () => root?.unmount());

afterEach(async () => {
  await unmount();
  root = null;
  document.body.replaceChildren();
});

const fire = (type: string, fields: object = {}) => {
  const event = Object.assign(new Event(type, { cancelable: true, bubbles: true }), fields);
  window.dispatchEvent(event);
  return event;
};

describe("useShortcuts", () => {
  it("keeps the browser from zooming the page on Strg+wheel, and Cmd+wheel", async () => {
    await mount(source());
    expect(fire("wheel", { ctrlKey: true, metaKey: false }).defaultPrevented).toBe(true);
    expect(fire("wheel", { ctrlKey: false, metaKey: true }).defaultPrevented).toBe(true);
  });

  it("leaves Safari's pinch gestures to the page, so the interface stays zoomable", async () => {
    await mount(source());
    expect(fire("gesturestart").defaultPrevented).toBe(false);
    expect(fire("gesturechange").defaultPrevented).toBe(false);
  });

  it("leaves the plain wheel alone", async () => {
    await mount(source());
    expect(fire("wheel", { ctrlKey: false, metaKey: false }).defaultPrevented).toBe(false);
  });

  it("runs the handler of a shortcut key, and only one that has a handler", async () => {
    const zoomReset = vi.fn();
    await mount(source(), { zoomReset });
    const press = (key: string) =>
      fire("keydown", { key, ctrlKey: true, metaKey: false, altKey: false, shiftKey: false });
    expect(press("0").defaultPrevented).toBe(true);
    expect(zoomReset).toHaveBeenCalledOnce();
    expect(press("-").defaultPrevented).toBe(false);
  });

  it("removes its listeners and the frame's subscription when unmounted", async () => {
    const editor = source();
    const zoomReset = vi.fn();
    await mount(editor, { zoomReset });
    await unmount();
    root = null;
    expect(editor.stopped).toHaveBeenCalledOnce();
    expect(fire("wheel", { ctrlKey: true, metaKey: false }).defaultPrevented).toBe(false);
    expect(
      fire("keydown", { key: "0", ctrlKey: true, metaKey: false, altKey: false, shiftKey: false })
        .defaultPrevented,
    ).toBe(false);
    expect(zoomReset).not.toHaveBeenCalled();
  });
});
