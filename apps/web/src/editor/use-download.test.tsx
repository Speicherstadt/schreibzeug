import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MenuItem } from "../ui/menu";
import { useDownload } from "./use-download";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;

const Probe = ({ onDownload, items }: { onDownload: () => unknown; items: MenuItem[] }) => {
  const { failure, download, items: entries } = useDownload(onDownload, items);
  return (
    <>
      <button type="button" onClick={download}>
        Herunterladen
      </button>
      {entries.map(({ label, onSelect, disabled }) => (
        <button key={label} type="button" disabled={disabled} onClick={onSelect}>
          {label}
        </button>
      ))}
      {failure && (
        <p key={failure.attempt} role="alert">
          {failure.message}
        </p>
      )}
    </>
  );
};

const show = (onDownload: () => unknown, items: MenuItem[] = []) =>
  act(async () => root.render(<Probe onDownload={onDownload} items={items} />));
const click = (label = "Herunterladen") =>
  act(async () => [...host.querySelectorAll("button")].find((b) => b.textContent === label)?.click());
const alert = () => host.querySelector('[role="alert"]');

beforeEach(() => {
  vi.useFakeTimers();
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
});

describe("useDownload", () => {
  it("keeps the reason for 15 seconds, long enough to read a long one", async () => {
    await show(() => Promise.reject(new Error("Kein Speicher")));
    await click();
    await act(async () => vi.advanceTimersByTime(14_900));
    expect(alert()?.textContent).toBe(
      "Die Datei ließ sich nicht herunterladen: Im Editor ist ein Fehler aufgetreten. Versuche es noch einmal.",
    );
    await act(async () => vi.advanceTimersByTime(200));
    expect(alert()).toBeNull();
  });

  it("starts the 15 seconds anew with every failure", async () => {
    await show(() => Promise.reject(new Error("Kein Speicher")));
    await click();
    await act(async () => vi.advanceTimersByTime(10_000));
    await click();
    await act(async () => vi.advanceTimersByTime(10_000));
    expect(alert()).not.toBeNull();
  });

  it("says the same reason again when the download throws at once, as the text editor's does", async () => {
    await show(() => {
      throw new Error("Kein Speicher");
    });
    await click();
    const first = alert();
    expect(first).not.toBeNull();
    await click();
    expect(alert()).not.toBeNull();
    expect(alert()).not.toBe(first);
  });

  it("takes the failure away as soon as a later download gave the file", async () => {
    const onDownload = vi.fn().mockRejectedValueOnce(new Error("Kein Speicher")).mockResolvedValue(undefined);
    await show(onDownload);
    await click();
    expect(alert()).not.toBeNull();
    await click();
    expect(alert()).toBeNull();
  });

  it("does not report an earlier failure after a later download gave the file", async () => {
    const first = Promise.withResolvers<void>();
    const onDownload = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(undefined);
    await show(onDownload);
    await click();
    await click();
    await act(async () => first.reject(new Error("Failed to fetch")));
    expect(alert()).toBeNull();
  });

  it("keeps no failure of the first once the second, started before it, gave the file", async () => {
    const [first, second] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
    const onDownload = vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await show(onDownload);
    await click();
    await click();
    await act(async () => first.reject(new Error("Failed to fetch")));
    await act(async () => second.resolve());
    expect(alert()).toBeNull();
  });

  it("tells a failed CSV although the file itself, started later, came through", async () => {
    const csv = Promise.withResolvers<void>();
    await show(() => Promise.resolve(), [{ label: "CSV", onSelect: () => csv.promise }]);
    await click("CSV");
    await click();
    await act(async () => csv.reject(new Error("Kein Speicher")));
    expect(alert()).not.toBeNull();
  });

  it("keeps what an entry says about itself", async () => {
    const onSelect = vi.fn();
    await show(() => {}, [{ label: "CSV", onSelect, disabled: true }]);
    await click("CSV");
    expect(onSelect).not.toHaveBeenCalled();
  });
});
