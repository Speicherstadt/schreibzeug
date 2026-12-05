import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MenuButton } from "./menu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;
const mount = async (
  props: { up?: boolean; onSelect?: () => void; onKeyDown?: (event: unknown) => void } = {},
) => {
  const host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
  await act(async () =>
    root?.render(
      <MenuButton
        label="Menü"
        up={props.up ?? false}
        onKeyDown={props.onKeyDown}
        groups={[
          [
            { label: "Eins", onSelect: props.onSelect ?? (() => {}) },
            { label: "Zwei", onSelect: () => {} },
          ],
        ]}
      >
        Offen
      </MenuButton>,
    ),
  );
  return host;
};

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
});

const trigger = (host: HTMLElement) => host.querySelector("button") as HTMLButtonElement;
const key = (target: Element | null, name: string) =>
  act(async () => void target?.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true })));
const role = () => document.activeElement?.getAttribute("role") ?? "";

describe("MenuButton", () => {
  it.each(["Enter", "Space"])(
    "opens with the focus on the first entry for %s (a click without a pointer)",
    async () => {
      const host = await mount();
      await act(async () => trigger(host).click());
      expect(trigger(host).getAttribute("aria-expanded")).toBe("true");
      expect(role()).toBe("menuitem");
      expect(document.activeElement?.textContent).toBe("Eins");
    },
  );

  it("opens with the focus on the first entry for the arrow down key", async () => {
    const host = await mount();
    await key(trigger(host), "ArrowDown");
    expect(document.activeElement?.textContent).toBe("Eins");
  });

  it("still opens for the arrow down key when the caller passes its own key handler", async () => {
    const onKeyDown = vi.fn();
    const host = await mount({ onKeyDown });
    await key(trigger(host), "ArrowDown");
    expect(onKeyDown).toHaveBeenCalledOnce();
    expect(document.activeElement?.textContent).toBe("Eins");
  });

  it("opens without moving the focus into the menu for a mouse click", async () => {
    const host = await mount();
    await act(async () => trigger(host).dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
    expect(trigger(host).getAttribute("aria-expanded")).toBe("true");
    expect(role()).not.toBe("menuitem");
  });

  it("closes on Escape and gives the focus back to the button", async () => {
    const host = await mount();
    await key(trigger(host), "ArrowDown");
    await key(document.activeElement, "Escape");
    expect(host.querySelector("[role=menu]")).toBeNull();
    expect(document.activeElement).toBe(trigger(host));
  });

  it("runs the chosen entry, closes and gives the focus back to the button", async () => {
    const onSelect = vi.fn();
    const host = await mount({ onSelect });
    await act(async () => trigger(host).click());
    await act(async () => (document.activeElement as HTMLElement).click());
    expect(onSelect).toHaveBeenCalledOnce();
    expect(host.querySelector("[role=menu]")).toBeNull();
    expect(document.activeElement).toBe(trigger(host));
  });

  it("opens above the button and scrolls when asked to open upwards", async () => {
    const host = await mount({ up: true });
    await act(async () => trigger(host).click());
    const panel = host.querySelector("[data-panel]") as HTMLElement;
    expect(panel.className).toContain("bottom-full");
    expect(panel.className).toContain("overflow-y-auto");
  });
});
