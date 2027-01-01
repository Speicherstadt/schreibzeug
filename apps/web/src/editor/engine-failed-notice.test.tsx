import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EngineFailedNotice } from "./engine-failed-notice";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;

const show = (onDownload: () => unknown, onReopen = () => {}) =>
  act(async () =>
    root.render(<EngineFailedNotice readOnly={false} onDownload={onDownload} onReopen={onReopen} />),
  );
const click = (label: string) =>
  act(async () => {
    [...host.querySelectorAll("button")].find((button) => button.textContent === label)?.click();
  });
const alerts = () => [...host.querySelectorAll('[role="alert"]')].map((alert) => alert.textContent);

beforeEach(() => {
  root = createRoot(host);
});
afterEach(() => act(async () => root.unmount()));

describe("EngineFailedNotice", () => {
  it("says when the failed engine gives no copy, and lets the person try again", async () => {
    const onDownload = vi.fn().mockRejectedValueOnce(new Error("Kein Speicher")).mockResolvedValue(undefined);
    await show(onDownload);
    expect(alerts()).toHaveLength(1);
    await click("Kopie herunterladen");
    expect(alerts()[1]).toBe(
      "Die Kopie ließ sich nicht erstellen: Im Editor ist ein Fehler aufgetreten. Versuche es noch einmal.",
    );
    await click("Kopie herunterladen");
    expect(alerts()).toHaveLength(1);
  });

  it("makes one copy however often it is pressed", async () => {
    const onDownload = vi.fn(() => new Promise<void>(() => {}));
    await show(onDownload);
    await click("Kopie herunterladen");
    await click("Kopie herunterladen");
    expect(onDownload).toHaveBeenCalledTimes(1);
  });

  it("opens the file again on „Neu laden“ only", async () => {
    const onReopen = vi.fn();
    await show(() => {}, onReopen);
    await click("Kopie herunterladen");
    expect(onReopen).not.toHaveBeenCalled();
    await click("Neu laden");
    expect(onReopen).toHaveBeenCalledTimes(1);
  });
});
