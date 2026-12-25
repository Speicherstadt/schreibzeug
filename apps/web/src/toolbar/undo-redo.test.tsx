import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TextToolbar } from "./text-toolbar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;
const onUndo = vi.fn();

const show = (canUndo: boolean) =>
  act(async () =>
    root.render(
      <TextToolbar
        state={{ modified: false, line: 1, column: 1, block: "paragraph", marks: [], canUndo, canRedo: true }}
        disabled={false}
        mode="live"
        onMode={() => {}}
        run={() => {}}
        onUndo={onUndo}
        onRedo={() => {}}
        onLink={() => {}}
        onTable={() => {}}
      />,
    ),
  );
const tool = (name: string) => host.querySelector(`button[aria-label="${name}"]`) as HTMLButtonElement;

beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
  onUndo.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("undo and redo in a toolbar", () => {
  it("is `disabled` with nothing to undo, as long as the focus is elsewhere", async () => {
    await show(false);
    expect(tool("Rückgängig").disabled).toBe(true);
  });

  it("stays focusable when it locks under the focus, and is `disabled` once the focus leaves", async () => {
    await show(true);
    act(() => tool("Rückgängig").focus());
    await show(false);
    expect(tool("Rückgängig").disabled).toBe(false);
    expect(tool("Rückgängig").getAttribute("aria-disabled")).toBe("true");
    await act(async () => tool("Rückgängig").click());
    expect(onUndo).not.toHaveBeenCalled();
    act(() => tool("Wiederholen").focus());
    expect(tool("Rückgängig").disabled).toBe(true);
  });

  it("goes on undoing while Enter is held", async () => {
    await show(true);
    const held = new KeyboardEvent("keydown", {
      key: "Enter",
      repeat: true,
      bubbles: true,
      cancelable: true,
    });
    await act(async () => tool("Rückgängig").dispatchEvent(held));
    expect(held.defaultPrevented).toBe(false);
  });

  it("keeps the focus when only the window loses it", async () => {
    await show(true);
    act(() => tool("Rückgängig").focus());
    await show(false);
    // Beim Wechsel in ein anderes Fenster kommt `blur`, `document.activeElement` bleibt aber der Knopf.
    await act(async () => tool("Rückgängig").dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(tool("Rückgängig").disabled).toBe(false);
  });
});
