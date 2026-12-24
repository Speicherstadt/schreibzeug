import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSlideShow } from "./use-slide-show";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let present: ((from: "current" | "beginning") => Promise<void>) | null;

const Show = ({ editor, running }: { editor: Parameters<typeof useSlideShow>[0]; running: boolean }) => {
  present = useSlideShow(editor, { current: host }, running, true);
  return null;
};
const editorWith = (start: () => void) => {
  const slideShow = { start: vi.fn(start), end: vi.fn(), next: vi.fn(), previous: vi.fn() };
  return { slideShow, resize: vi.fn() };
};

beforeEach(() => {
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(document.body.appendChild(document.createElement("div")));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

it("starts again after a start that failed", async () => {
  const editor = editorWith(() => {});
  editor.slideShow.start.mockImplementationOnce(() => {
    throw new Error("Die Engine startet nicht.");
  });
  await act(async () => root.render(<Show editor={editor} running={false} />));
  await expect(present?.("beginning")).rejects.toThrow("Die Engine startet nicht.");
  await present?.("current");
  expect(editor.slideShow.start.mock.calls).toEqual([["beginning"], ["current"]]);
});

it("starts in the editor's area where a frame has no full screen", async () => {
  const frame = host.appendChild(document.createElement("iframe"));
  Object.defineProperty(frame, "requestFullscreen", { value: undefined });
  const editor = editorWith(() => {});
  await act(async () => root.render(<Show editor={editor} running={false} />));
  await present?.("current");
  expect(editor.slideShow.start.mock.calls).toEqual([["current"]]);
});
