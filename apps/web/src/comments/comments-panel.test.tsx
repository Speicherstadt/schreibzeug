import type { Comment } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommentsPanel, type CommentTarget } from "./comments-panel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;

const commands = { add: vi.fn(), reply: vi.fn(), setResolved: vi.fn(), remove: vi.fn(), select: vi.fn() };

const showComposing = (readOnly: boolean) =>
  act(async () =>
    root.render(
      <CommentsPanel
        comments={[]}
        active={[]}
        commands={commands}
        readOnly={readOnly}
        locked={false}
        composing
        request={1}
        onComposed={() => {}}
        onClose={() => {}}
      />,
    ),
  );

/** Die Spalte nur zum Ansehen, mit den Kommentaren des gezeigten Dokuments oder Blatts. */
const showToRead = (target: CommentTarget, comments: Comment[]) =>
  act(async () =>
    root.render(
      <CommentsPanel
        comments={comments}
        active={[]}
        commands={commands}
        readOnly
        locked={false}
        composing={false}
        request={0}
        target={target}
        onComposed={() => {}}
        onClose={() => {}}
      />,
    ),
  );

beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("CommentsPanel", () => {
  it("has a field for a new comment for someone who may edit", async () => {
    await showComposing(false);
    expect(host.querySelectorAll("textarea")).toHaveLength(1);
  });

  it("has no field for a new comment for someone who may only look, even when one is asked for", async () => {
    await showComposing(true);
    expect(host.querySelectorAll("textarea")).toHaveLength(0);
  });

  it("gives no advice to add a comment on an empty sheet that one may only look at", async () => {
    await showToRead("cell", []);
    expect(host.querySelector("aside > p")?.textContent).toMatch(
      /^(Keine Kommentare auf diesem Blatt\.|No comments on this sheet\.)$/,
    );
  });

  it("leads to the place of a comment in a text whose quote is blank", async () => {
    const author = { authorId: "a", author: "Anna", time: 1 };
    const comment = {
      ...author,
      id: "k7",
      guid: "",
      text: "Hier",
      quote: "  ",
      resolved: false,
      replies: [],
    };
    await showToRead("selection", [comment]);
    const button = host.querySelector<HTMLButtonElement>("article button");
    expect(button?.textContent).toMatch(/^(Zur Stelle springen|Show in document)$/);
    button?.click();
    expect(commands.select).toHaveBeenCalledWith("k7");
  });

  it("still leads to the place after the engine failed, but takes no change", async () => {
    const author = { authorId: "a", author: "Anna", time: 1 };
    const comment = {
      ...author,
      id: "k7",
      guid: "",
      text: "Hier",
      quote: null,
      resolved: false,
      replies: [],
    };
    await act(async () =>
      root.render(
        <CommentsPanel
          comments={[comment]}
          active={[]}
          commands={commands}
          readOnly={false}
          locked
          composing={false}
          request={0}
          target="slide"
          onComposed={() => {}}
          onClose={() => {}}
        />,
      ),
    );
    const [place, ...others] = host.querySelectorAll<HTMLButtonElement>("article button");
    commands.select.mockClear();
    place?.click();
    expect(commands.select).toHaveBeenCalledWith("k7");
    expect(others.map((button) => button.disabled)).toEqual([true, true, true]);
    expect(host.querySelector("textarea")?.readOnly).toBe(true);
  });
});
