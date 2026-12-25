import { afterEach, expect, it, vi } from "vitest";
import { openLink } from "./use-links";

afterEach(() => {
  vi.unstubAllGlobals();
});

/** Womit `window.open` gerufen wird, wenn jemand auf diese Adresse klickt. */
const opened = (url: string) => {
  const open = vi.fn();
  vi.stubGlobal("window", { open });
  openLink(url);
  return open.mock.calls;
};

it("opens web and mail addresses in a new tab that knows nothing of Schreibzeug", () => {
  for (const url of ["https://example.org/", "HTTP://example.org", "mailto:info@example.org"])
    expect(opened(url)).toEqual([[url, "_blank", "noopener,noreferrer"]]);
});

it("opens nothing else a document may carry", () => {
  for (const url of [
    "",
    "javascript:alert(1)",
    " javascript:alert(1)",
    "java\nscript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "blob:https://example.org/1",
    "//example.org",
    "example.org",
  ])
    expect(opened(url)).toEqual([]);
});
