import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CopyButton } from "./copy-button";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;

const withClipboard = (writeText: (text: string) => Promise<void>) =>
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });

const show = (element: React.ReactElement) => act(async () => root.render(element));
const click = () =>
  act(async () => {
    host.querySelector("button")?.click();
  });
const status = () => host.querySelector('[role="status"]');

beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("CopyButton", () => {
  it("is named by its label and has its live region in place before anything is said", async () => {
    await show(<CopyButton text="geheim" label="Zugangsschlüssel kopieren" />);
    expect(host.querySelector("button")?.getAttribute("aria-label")).toBe("Zugangsschlüssel kopieren");
    expect(status()?.textContent).toBe("");
  });

  it("copies the text and says so, with the text of the caller or a general one", async () => {
    const writeText = vi.fn(async () => {});
    withClipboard(writeText);
    await show(<CopyButton text="https://example.org/x" label="Link kopieren" />);
    await click();
    expect(writeText).toHaveBeenCalledWith("https://example.org/x");
    expect(status()?.textContent).toBe("Kopiert.");

    await show(<CopyButton text="t" label="Link für Clara kopieren" copiedText="Link für Clara kopiert." />);
    await click();
    expect(status()?.textContent).toBe("Link für Clara kopiert.");
  });

  it("says that copying did not work when the clipboard refuses, without an unhandled rejection", async () => {
    withClipboard(() => Promise.reject(new DOMException("denied", "NotAllowedError")));
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    await show(<CopyButton text="geheim" label="Link kopieren" />);
    await click();
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off("unhandledRejection", unhandled);
    expect(status()?.textContent).toBe("Kopieren ging nicht. Markiere den Text und kopiere ihn selbst.");
    expect(unhandled).not.toHaveBeenCalled();
  });

  it("says that copying did not work when there is no clipboard at all (plain http)", async () => {
    Object.defineProperty(navigator, "clipboard", { value: undefined, configurable: true });
    await show(<CopyButton text="geheim" label="Link kopieren" />);
    await click();
    expect(status()?.textContent).toBe("Kopieren ging nicht. Markiere den Text und kopiere ihn selbst.");
  });

  it("never says the copied text itself", async () => {
    withClipboard(async () => {});
    await show(<CopyButton text="sz_geheimer-schluessel" label="Zugangsschlüssel kopieren" />);
    await click();
    expect(host.textContent).not.toContain("sz_geheimer-schluessel");
  });
});
