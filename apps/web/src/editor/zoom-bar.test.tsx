import type { ViewCommands } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ZoomBar } from "./zoom-bar";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const view = () =>
  ({
    zoomIn: vi.fn(),
    zoomOut: vi.fn(),
    setZoom: vi.fn(),
    fitWidth: vi.fn(),
    fitPage: vi.fn(),
  }) as unknown as ViewCommands;

let root: Root | null = null;
const mount = async (zoom: number | null, commands: ViewCommands | null = view(), sheet = false) => {
  const host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root?.render(<ZoomBar view={commands} zoom={zoom} sheet={sheet} />));
  return host;
};

afterEach(async () => {
  await act(async () => root?.unmount());
  document.body.replaceChildren();
});

const byLabel = (host: HTMLElement, label: RegExp) =>
  [...host.querySelectorAll<HTMLElement>("button")].find((button) =>
    label.test(button.getAttribute("aria-label") ?? ""),
  );

describe("ZoomBar", () => {
  it("is a group whose value button names the zoom for a screen reader", async () => {
    const host = await mount(150);
    expect(host.querySelector("fieldset")?.getAttribute("aria-label")).toBe("Zoom");
    expect(host.querySelector("[role=toolbar]")).toBeNull();
    expect(byLabel(host, /^Zoom, 150 %$/)?.textContent).toBe("150 %");
  });

  it("names the button only Zoom while the engine has not told the value", async () => {
    const host = await mount(null);
    expect(byLabel(host, /^Zoom$/)?.textContent).toBe("");
  });

  it("shows the keys in the titles of the buttons and zooms by them", async () => {
    const commands = view();
    const host = await mount(100, commands);
    const out = byLabel(host, /^Verkleinern$/);
    expect(out?.title).toBe("Verkleinern (Strg+-)");
    expect(byLabel(host, /^Vergrößern$/)?.title).toBe("Vergrößern (Strg++)");
    await act(async () => out?.click());
    expect(commands.zoomOut).toHaveBeenCalledOnce();
  });

  it("shows Strg+= for zoom in in a sheet, where the engine keeps Strg+Umschalt+=", async () => {
    const host = await mount(100, view(), true);
    expect(byLabel(host, /^Vergrößern$/)?.title).toBe("Vergrößern (Strg+=)");
    expect(byLabel(host, /^Verkleinern$/)?.title).toBe("Verkleinern (Strg+-)");
  });

  it("disables everything until the engine is ready", async () => {
    const host = await mount(null, null);
    for (const button of host.querySelectorAll("button")) expect(button.disabled).toBe(true);
  });

  it("opens the menu with the focus on the first entry for Enter and the arrow down, and gives the focus back after Escape", async () => {
    const host = await mount(100);
    const value = byLabel(host, /^Zoom, 100 %$/) as HTMLElement;
    await act(async () =>
      value.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })),
    );
    expect(value.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement?.getAttribute("role")).toMatch(/^menuitem/);
    const menu = host.querySelector("[role=menu]") as HTMLElement;
    expect(menu.querySelector("button")?.className).toContain("h-10");
    await act(async () =>
      document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })),
    );
    expect(host.querySelector("[role=menu]")).toBeNull();
    expect(document.activeElement).toBe(value);
  });

  it("opens with the focus on the first entry for Enter and Space, which click without a pointer", async () => {
    const host = await mount(100);
    await act(async () => byLabel(host, /^Zoom, 100 %$/)?.click());
    expect(document.activeElement?.getAttribute("role")).toMatch(/^menuitem/);
  });

  it("gives the focus back after an entry was chosen, and a mouse click does not steal it into the menu", async () => {
    const commands = view();
    const host = await mount(100, commands);
    const value = byLabel(host, /^Zoom, 100 %$/) as HTMLElement;
    // A mouse click has a `detail` of 1; `click()` and Enter or Space give 0.
    await act(async () => value.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 })));
    expect(value.getAttribute("aria-expanded")).toBe("true");
    expect(document.activeElement?.getAttribute("role") ?? "").not.toMatch(/^menuitem/);
    const entry = [...host.querySelectorAll<HTMLElement>("[role^=menuitem]")].find((item) =>
      item.textContent?.includes("200 %"),
    );
    await act(async () => entry?.click());
    expect(commands.setZoom).toHaveBeenCalledWith(200);
    expect(document.activeElement).toBe(value);
  });
});
