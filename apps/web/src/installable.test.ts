import { afterEach, describe, expect, it, vi } from "vitest";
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
    for (const link of document.querySelectorAll('link[rel="manifest"]')) link.remove();
  });

  it("links the manifest and registers the service worker", async () => {
    const register = vi.fn(() => Promise.resolve({} as ServiceWorkerRegistration));
    await makeInstallable(document, { register });
    expect(document.querySelector('link[rel="manifest"]')?.getAttribute("href")).toBe(
      "/manifest.webmanifest",
    );
    expect(register).toHaveBeenCalledWith("/sw.js");
  });

  it("still links the manifest where the browser has no service workers or refuses one", async () => {
    await makeInstallable(document, undefined);
    expect(document.querySelectorAll('link[rel="manifest"]')).toHaveLength(1);
    document.querySelector('link[rel="manifest"]')?.remove();

    const register = vi.fn(() => Promise.reject(new Error("refused")));
    await expect(makeInstallable(document, { register })).resolves.toBeUndefined();
    expect(document.querySelectorAll('link[rel="manifest"]')).toHaveLength(1);
  });
});
