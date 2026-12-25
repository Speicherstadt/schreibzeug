import { afterEach, expect, it, vi } from "vitest";
import { openLink } from "./use-links";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Darauf wirft `window.open` in Chromium einen SyntaxError (nachgemessen). */
const REFUSED = ["https://", "http://%zz", "https://[", "https://example.org:99999"];

/** Öffnet die Adresse mit einem `window.open`, das wie der Browser wirft, und sagt, was ankam. */
const opened = (url: string) => {
  const open = vi.fn((address: string) => {
    if (REFUSED.includes(address)) throw new DOMException("invalid", "SyntaxError");
  });
  vi.stubGlobal("window", { open });
  openLink(url);
  return open.mock.calls.map(([address]) => address);
};

it("opens no address the browser would refuse with an error", () => {
  for (const url of REFUSED) expect(opened(url)).toEqual([]);
});

it("still opens web and mail addresses", () => {
  for (const url of ["https://example.org/ä b", "HTTP://localhost:8080", "mailto:info@example.org"])
    expect(opened(url)).toEqual([url]);
});
