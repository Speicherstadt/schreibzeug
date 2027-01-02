import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useReopen, useReopenUnused } from "./use-reopen";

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

const Page = ({ reopen }: { reopen: () => void }) => {
  useReopenUnused(reopen, false);
  return null;
};

describe("Neu öffnen, wenn neben dem Dokument nichts Angefangenes steht", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });
  const openPage = async (beside: HTMLElement) => {
    document.body.append(beside);
    const reopen = vi.fn();
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Page reopen={reopen} />));
    vi.advanceTimersByTime(1_000);
    return reopen;
  };

  it("öffnet sofort neu, neben einem leeren Textfeld", async () => {
    expect(await openPage(document.createElement("textarea"))).toHaveBeenCalledTimes(1);
  });

  it("wartet, solange das Vollbild einer Vorführung steht, auch bevor sie läuft", async () => {
    const screen: { element: Element | null } = { element: document.body };
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => screen.element });
    const reopen = await openPage(document.createElement("p"));
    expect(reopen).not.toHaveBeenCalled();
    screen.element = null;
    vi.advanceTimersByTime(1_000);
    expect(reopen).toHaveBeenCalledTimes(1);
    Reflect.deleteProperty(document, "fullscreenElement");
  });

  it("wartet auf einen offenen Dialog", async () => {
    const dialog = document.createElement("dialog");
    dialog.setAttribute("open", "");
    const reopen = await openPage(dialog);
    expect(reopen).not.toHaveBeenCalled();
    dialog.removeAttribute("open");
    vi.advanceTimersByTime(1_000);
    expect(reopen).toHaveBeenCalledTimes(1);
  });

  it("wartet, solange jemand in ein Feld tippt, etwa den Dateinamen, aber nicht auf ein Kästchen", async () => {
    const name = document.createElement("input");
    document.body.append(name);
    name.focus();
    const reopen = await openPage(document.createElement("p"));
    expect(reopen).not.toHaveBeenCalled();
    name.blur();
    vi.advanceTimersByTime(1_000);
    expect(reopen).toHaveBeenCalledTimes(1);

    const box = Object.assign(document.createElement("input"), { type: "checkbox" });
    document.body.append(box);
    box.focus();
    expect(await openPage(document.createElement("p"))).toHaveBeenCalledTimes(1);
  });

  it("wartet auf einen angefangenen Kommentar", async () => {
    const comment = document.createElement("textarea");
    comment.value = "Stimmt das";
    const reopen = await openPage(comment);
    expect(reopen).not.toHaveBeenCalled();
    comment.value = "";
    vi.advanceTimersByTime(1_000);
    expect(reopen).toHaveBeenCalledTimes(1);
  });
});
