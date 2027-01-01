import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LeaveDialog } from "./leave-dialog";
import type { LeaveQuestion } from "./use-leave-after-save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
const stay = vi.fn();
let root: Root;

const Page = () => {
  const [question, setQuestion] = useState<LeaveQuestion | null>("failed");
  const answer = () => {
    stay();
    setQuestion(null);
  };
  return <LeaveDialog leaving={{ isLeaving: true, question, stay: answer, leave: () => {} }} reason={null} />;
};

const dialog = () => document.querySelector("dialog");

beforeEach(async () => {
  stay.mockClear();
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Page />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("stays once per answer: that the dialog has closed is no second one, which would end the next way out", async () => {
  await act(async () => dialog()?.querySelector("button")?.click());
  expect(dialog()?.open).toBe(false);
  // Der Browser meldet das Schließen erst danach; da kann schon das nächste „Zurück“ unterwegs sein.
  await act(async () => dialog()?.dispatchEvent(new Event("close")));
  expect(stay).toHaveBeenCalledTimes(1);
});

it("stays with Escape, too", async () => {
  await act(async () => dialog()?.close());
  expect(stay).toHaveBeenCalledTimes(1);
});
