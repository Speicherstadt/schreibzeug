import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PastingNotice } from "./pasting-notice";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** Der Text der Live-Region; null, wenn es sie nicht gibt. */
const said = () => host.querySelector('[role="status"]')?.textContent ?? null;

it("keeps its live region there before it says something, or a screen reader would not read it out", async () => {
  const root = createRoot(host);
  const show = (pasting: boolean, leaving = false) =>
    act(async () => root.render(<PastingNotice pasting={pasting} leaving={leaving} />));
  await show(false);
  expect(said()).toBe("");
  await show(true);
  expect(said()).toBe("");
  await act(async () => vi.advanceTimersByTime(700));
  expect(said()).toBe("Bilder werden eingefügt … Tippen geht gleich wieder.");
  await show(false);
  expect(said()).toBe("");
  // Wer gehen will, erfährt sofort, warum sich noch nichts tut.
  await show(true, true);
  expect(said()).toBe("Bilder werden noch eingefügt, danach schließt sich das Dokument …");
  await act(async () => root.unmount());
});
