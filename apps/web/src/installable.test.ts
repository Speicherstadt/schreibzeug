import { afterEach, describe, expect, it } from "vitest";
import { belongsInstalled, makeInstallable } from "./installable";

const server = { mode: "server" } as const;

describe("installing the app from the browser", () => {
  it("is offered for a Schreibzeug server in a window of the browser's own", () => {
    expect(belongsInstalled({ info: server, embedded: false, desktop: false })).toBe(true);
  });

  it("is not offered in Kontext's frame, in the desktop app or on the local server", () => {
    expect(belongsInstalled({ info: server, embedded: true, desktop: false })).toBe(false);
    expect(belongsInstalled({ info: server, embedded: false, desktop: true })).toBe(false);
    expect(
      belongsInstalled({ info: { mode: "local", rootName: "Dokumente" }, embedded: false, desktop: false }),
    ).toBe(false);
  });
});

describe("makeInstallable", () => {
  afterEach(() => {
    for (const link of document.querySelectorAll('link[rel="manifest"], link[rel="apple-touch-icon"]'))
      link.remove();
  });

  it("links the manifest once", () => {
    makeInstallable(document);
    const links = document.querySelectorAll('link[rel="manifest"]');
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute("href")).toBe("/manifest.webmanifest");
  });

  it("links the icon for Safari's home screen once", () => {
    makeInstallable(document);
    const links = document.querySelectorAll('link[rel="apple-touch-icon"]');
    expect(links).toHaveLength(1);
    expect(links[0]?.getAttribute("href")).toBe("/apple-touch-icon.png");
  });
});
