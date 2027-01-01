import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { useReopenToView } from "./use-reopen-to-view";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Props = { reopen?: () => void; failed?: boolean; isLeaving?: boolean };

const Editor = ({ reopen, failed = false, isLeaving = false }: Props) => {
  useReopenToView(reopen, { failed, isLeaving });
  return null;
};

const openEditor = async (first: Props) => {
  const root = createRoot(document.createElement("div"));
  const show = (props: Props) => act(async () => root.render(<Editor {...props} />));
  await show(first);
  return show;
};

describe("Zum Ansehen neu öffnen", () => {
  it("öffnet einmal neu, sobald die Person nur noch ansehen darf", async () => {
    const reopen = vi.fn();
    const show = await openEditor({});
    await show({ reopen });
    await show({ reopen });
    expect(reopen).toHaveBeenCalledTimes(1);
  });

  it("wartet, solange jemand gehen will, und öffnet neu, wenn die Person bleibt", async () => {
    const reopen = vi.fn();
    const show = await openEditor({ isLeaving: true });
    await show({ reopen, isLeaving: true });
    expect(reopen).not.toHaveBeenCalled();
    await show({ reopen });
    expect(reopen).toHaveBeenCalledTimes(1);
  });

  it("öffnet nach einem Ausfall der Engine nicht von selbst neu", async () => {
    const reopen = vi.fn();
    await openEditor({ reopen, failed: true });
    expect(reopen).not.toHaveBeenCalled();
  });
});
