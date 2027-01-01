import type { CommentCommands } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useCommentsPanel } from "./use-comments-panel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
const state = { comments: [], activeComments: [] };
const add = vi.fn<CommentCommands["add"]>();
const editor = {
  comments: {
    add,
    existing: () => null,
    reply: vi.fn(),
    setResolved: vi.fn(),
    remove: vi.fn(),
    select: vi.fn(),
  },
  resize: () => {},
};
let root: Root;

const View = () => {
  const { button, compose, panel } = useCommentsPanel(editor, state, false, false);
  return (
    <>
      {button}
      <button type="button" data-compose onClick={compose} />
      {panel}
    </>
  );
};

const click = (selector: string) => act(async () => host.querySelector<HTMLElement>(selector)?.click());
const field = () => host.querySelector("textarea");

const write = (text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(field(), text);
    field()?.dispatchEvent(new Event("input", { bubbles: true }));
  });

/** Schickt einen Kommentar ab, der noch auf seinen Absatz wartet, und schließt die Spalte. */
const closeWhileWaiting = async () => {
  const { promise, resolve } = Promise.withResolvers<string | null>();
  add.mockReturnValueOnce(promise);
  await click("[data-compose]");
  await write("Bitte prüfen");
  await act(async () => host.querySelector("form")?.requestSubmit());
  await click("[data-close-comments]");
  return () => act(async () => resolve("comment-1"));
};

describe("useCommentsPanel, while a new comment waits for its paragraph", () => {
  beforeEach(async () => {
    document.body.append(host);
    root = createRoot(host);
    await act(async () => root.render(<View />));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("stays closed when someone has closed it meanwhile", async () => {
    const accept = await closeWhileWaiting();
    await accept();
    expect(host.querySelector("aside")).toBeNull();
  });

  it("keeps the next comment begun meanwhile", async () => {
    const accept = await closeWhileWaiting();
    await click("[data-compose]");
    await write("Noch einer");
    await accept();
    expect(field()?.value).toBe("Noch einer");
  });
});
