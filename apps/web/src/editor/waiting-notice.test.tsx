import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { WaitingNotice, type WaitingNoticeProps } from "./waiting-notice";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

/** Der Text der Live-Region; null, wenn es sie nicht gibt. */
const said = () => host.querySelector('[role="status"]')?.textContent ?? null;

it.each([
  [
    "pasting",
    "Bilder werden eingefügt … Tippen geht gleich wieder.",
    "Bilder werden noch eingefügt, danach schließt sich das Dokument …",
  ],
  [
    "textWaiting",
    "Jemand anderes bearbeitet gerade diese Stelle. Dein Text erscheint, sobald sie frei ist.",
    "Dein Text ist noch nicht im Dokument. Es schließt sich, sobald er drin ist …",
  ],
] as const)(
  "keeps its live region there before it says something (%s), or a screen reader would not read it out",
  async (reason, late, leaving) => {
    const root = createRoot(host);
    const show = (props: Partial<WaitingNoticeProps>) =>
      act(async () =>
        root.render(<WaitingNotice pasting={false} textWaiting={false} leaving={false} {...props} />),
      );
    await show({});
    expect(said()).toBe("");
    await show({ [reason]: true });
    expect(said()).toBe("");
    await act(async () => vi.advanceTimersByTime(700));
    expect(said()).toBe(late);
    await show({});
    expect(said()).toBe("");
    // Wer gehen will, erfährt sofort, warum sich noch nichts tut.
    await show({ [reason]: true, leaving: true });
    expect(said()).toBe(leaving);
    await act(async () => root.unmount());
  },
);
