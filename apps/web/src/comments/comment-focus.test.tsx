import type { Comment } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommentsPanel } from "./comments-panel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;
const commands = {
  add: vi.fn(),
  existing: vi.fn(() => null),
  reply: vi.fn(),
  setResolved: vi.fn(),
  remove: vi.fn(),
  select: vi.fn(),
};
const comment = (id: string, text: string): Comment =>
  ({ id, text, author: "Anna", time: 0, quote: "", resolved: false, replies: [] }) as unknown as Comment;
const eins = comment("1", "Eins");
const zwei = comment("2", "Zwei");
const drei = comment("3", "Drei");

const show = (comments: Comment[]) =>
  act(async () =>
    root.render(
      <CommentsPanel
        comments={comments}
        active={[]}
        commands={commands}
        readOnly={false}
        locked={false}
        composing={false}
        request={0}
        onComposed={() => {}}
        onClose={() => {}}
      />,
    ),
  );
const card = (id: string) => host.querySelector(`[data-comment="${id}"]`) as HTMLElement;
/** Wie mit Enter: Ein `click` von der Tastatur hat `detail` 0. */
const removeByKeyboard = (id: string) =>
  act(async () => {
    const button = card(id).querySelector('[aria-label="Kommentar löschen"]') as HTMLButtonElement;
    button.focus();
    button.click();
  });

beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("the focus after deleting a comment with the keyboard", () => {
  it("stays in the answer someone began before the comment was gone", async () => {
    await show([eins, zwei, drei]);
    await removeByKeyboard("1");
    const answer = card("3").querySelector("textarea") as HTMLTextAreaElement;
    answer.focus();
    await show([zwei, drei]);
    expect(document.activeElement).toBe(answer);
  });

  it("makes the next card focusable only as long as it has the focus", async () => {
    await show([eins, zwei]);
    await removeByKeyboard("1");
    await show([zwei]);
    expect(document.activeElement).toBe(card("2"));
    (card("2").querySelector("textarea") as HTMLTextAreaElement).focus();
    expect(card("2").hasAttribute("tabindex")).toBe(false);
  });

  it("describes a card with its own text, not with that of an answer", async () => {
    await show([{ ...eins, replies: [{ text: "Antwort", author: "Ben", time: 0 }] } as unknown as Comment]);
    const described = document.getElementById(card("1").getAttribute("aria-describedby") ?? "");
    expect(described?.textContent).toBe("Eins");
  });
});
