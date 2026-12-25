import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useNotice } from "./use-notice";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
const say = { it: (_message: string) => {} };
const Probe = () => {
  const [notice, notify] = useNotice();
  say.it = notify;
  return notice;
};

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it.each([
  { length: 40, before: 5_900, after: 6_100 },
  // Drei Gründe auf einmal (use-missing-images.ts); bei rund 15 Zeichen je Sekunde liest man 17 s daran.
  { length: 260, before: 17_000, after: 19_000 },
])("keeps a message of $length characters long enough to read it", async ({ length, before, after }) => {
  const root = createRoot(host);
  await act(async () => root.render(<Probe />));
  await act(async () => say.it("x".repeat(length)));
  await act(async () => vi.advanceTimersByTime(before));
  expect(host.textContent).toHaveLength(length);
  await act(async () => vi.advanceTimersByTime(after - before));
  expect(host.textContent).toBe("");
  await act(async () => root.unmount());
});
