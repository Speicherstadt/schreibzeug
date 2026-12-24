import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useSlideShow } from "./use-slide-show";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let present: ((from: "current" | "beginning") => Promise<void>) | null;

type ShowProps = { editor: Parameters<typeof useSlideShow>[0]; running: boolean; hasSlides?: boolean };
const Show = ({ editor, running, hasSlides = true }: ShowProps) => {
  present = useSlideShow(editor, { current: host }, running, hasSlides);
  return null;
};
const editorWith = (start: () => void) => {
  const slideShow = { start: vi.fn(start), end: vi.fn(), next: vi.fn(), previous: vi.fn() };
  return { slideShow, resize: vi.fn(), focus: vi.fn() };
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

it("offers no start without slides", async () => {
  await act(async () =>
    root.render(<Show editor={editorWith(() => {})} running={false} hasSlides={false} />),
  );
  expect(present).toBeNull();
});

it("gives the document the focus after the show, unless it is outside the frame by then", async () => {
  const frame = host.appendChild(document.createElement("iframe"));
  const outside = document.body.appendChild(document.createElement("button"));
  const editor = editorWith(() => {});
  const show = (running: boolean) => act(async () => root.render(<Show editor={editor} running={running} />));
  await show(false);
  await show(true);
  outside.focus();
  await show(false);
  expect(editor.focus).not.toHaveBeenCalled();
  await show(true);
  frame.focus();
  await show(false);
  expect(editor.focus).toHaveBeenCalledOnce();
});

it("leaves the focus alone while no show has run", async () => {
  const frame = host.appendChild(document.createElement("iframe"));
  const editor = editorWith(() => {});
  frame.focus();
  await act(async () => root.render(<Show editor={editor} running={false} />));
  expect(editor.focus).not.toHaveBeenCalled();
});

it("lets the first new key after the show through", async () => {
  const frame = host.appendChild(document.createElement("iframe"));
  const win = new EventTarget();
  Object.defineProperty(frame, "contentWindow", { value: win });
  const editor = editorWith(() => {});
  await act(async () => root.render(<Show editor={editor} running />));
  frame.focus();
  await act(async () => root.render(<Show editor={editor} running={false} />));
  const press = (type: string) => win.dispatchEvent(new KeyboardEvent(type, { key: "x", cancelable: true }));
  expect([press("keydown"), press("keypress")]).toEqual([true, true]);
});

it("ignores the held key that gives a running show the focus back, until the next press", async () => {
  const frame = host.appendChild(document.createElement("iframe"));
  const win = Object.assign(new EventTarget(), { focus: vi.fn() });
  Object.defineProperty(frame, "contentWindow", { value: win });
  await act(async () => root.render(<Show editor={editorWith(() => {})} running />));
  await present?.("current");
  expect(win.focus).toHaveBeenCalledOnce();
  const press = (repeat: boolean) =>
    win.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", repeat, cancelable: true }));
  expect([press(true), press(true), press(false)]).toEqual([false, false, true]);
});
