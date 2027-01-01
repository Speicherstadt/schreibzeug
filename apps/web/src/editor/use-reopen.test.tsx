import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { useReopen } from "./use-reopen";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Props = { reopen?: () => void; isHeldBack?: boolean };

const Editor = ({ reopen, isHeldBack = false }: Props) => {
  useReopen(reopen, isHeldBack);
  return null;
};

const openEditor = async (first: Props) => {
  const root = createRoot(document.createElement("div"));
  const show = (props: Props) => act(async () => root.render(<Editor {...props} />));
  await show(first);
  return show;
};

describe("Neu öffnen", () => {
  it("öffnet einmal neu, sobald es nötig ist", async () => {
    const reopen = vi.fn();
    const show = await openEditor({});
    await show({ reopen });
    await show({ reopen });
    expect(reopen).toHaveBeenCalledTimes(1);
  });

  it("wartet, solange etwas dagegen spricht, und öffnet danach neu", async () => {
    const reopen = vi.fn();
    const show = await openEditor({ isHeldBack: true });
    await show({ reopen, isHeldBack: true });
    expect(reopen).not.toHaveBeenCalled();
    await show({ reopen });
    expect(reopen).toHaveBeenCalledTimes(1);
  });
});
