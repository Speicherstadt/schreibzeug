import { afterEach, expect, it, vi } from "vitest";
import { newConverter } from "./engine";

/** Ein Konverter-Worker, der nie antwortet. */
const workers: { isRunning: boolean }[] = [];
class SilentWorker {
  isRunning = true;
  constructor() {
    workers.push(this);
  }
  postMessage() {}
  terminate() {
    this.isRunning = false;
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  workers.length = 0;
});

// Der zweite Versuch auf dem alten Weg startete sonst einen neuen Worker, den niemand mehr beendet.
it("leaves no worker behind when a document is closed while it is saved as .odt", async () => {
  vi.stubGlobal("Worker", SilentWorker);
  const converter = newConverter();
  const saving = converter.convert(new Uint8Array([1]), "bin", "odt").catch((error: Error) => error.message);
  await Promise.resolve();
  converter.terminate();
  await Promise.race([saving, new Promise((resolve) => setTimeout(resolve, 50))]);
  expect(workers.map(({ isRunning }) => isRunning)).toEqual([false]);
});
