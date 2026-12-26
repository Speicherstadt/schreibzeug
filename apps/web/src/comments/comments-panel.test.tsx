import type { Comment } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommentsPanel, type CommentTarget } from "./comments-panel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;

const commands = {
  add: vi.fn(),
  existing: vi.fn<() => string | null>(() => null),
  reply: vi.fn(),
  setResolved: vi.fn(),
  remove: vi.fn(),
  select: vi.fn(),
};

const commentOn = (cell: string, resolved = false): Comment => ({
  id: cell,
  authorId: "u1",
  author: "Anna",
  text: `Kommentar an ${cell}`,
  time: 0,
  quote: cell,
  resolved,
  guid: "",
  replies: [],
});

const onComposed = vi.fn();

const showComposing = (readOnly: boolean, locked = false, request = 1, comments: Comment[] = []) =>
  act(async () =>
    root.render(
      <CommentsPanel
        comments={comments}
        active={[]}
        commands={commands}
        readOnly={readOnly}
        locked={locked}
        composing
        request={request}
        onComposed={onComposed}
        onClose={() => {}}
      />,
    ),
  );

const type = (field: HTMLTextAreaElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });

/** Schreibt einen Kommentar in das offene Feld und schickt ihn mit dem Knopf ab. */
const send = async (text: string) => {
  const field = host.querySelector("textarea");
  if (!field) throw new Error("Kein Feld für einen Kommentar.");
  await type(field, text);
  await act(async () => host.querySelector("form")?.requestSubmit());
  return field;
};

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
  vi.clearAllMocks();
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

  it("keeps the text and says why when the engine refuses a new comment, until it takes it", async () => {
    commands.add.mockReturnValueOnce(null).mockReturnValueOnce("comment-1");
    await showComposing(false);
    const field = await send("Bitte prüfen");
    expect(field.value).toBe("Bitte prüfen");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("nicht angelegt");
    expect(onComposed).not.toHaveBeenCalled();

    await send("Bitte prüfen");
    expect(commands.add).toHaveBeenLastCalledWith("Bitte prüfen");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(onComposed).toHaveBeenCalledOnce();
  });

  it("keeps the text while a new comment waits for the paragraph, and sends it only once", async () => {
    const { promise, resolve } = Promise.withResolvers<string | null>();
    commands.add.mockReturnValueOnce(promise).mockReturnValueOnce(Promise.resolve("comment-1"));
    await showComposing(false);
    const field = await send("Bitte prüfen");
    const button = host.querySelector('button[type="submit"]');
    expect(button?.getAttribute("aria-disabled")).toBe("true");
    expect(field.readOnly).toBe(true);
    await act(async () => host.querySelector("form")?.requestSubmit());
    expect(commands.add).toHaveBeenCalledOnce();

    await act(async () => resolve(null));
    expect(field.value).toBe("Bitte prüfen");
    expect(field.readOnly).toBe(false);
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("nicht angelegt");
    expect(onComposed).not.toHaveBeenCalled();

    await act(async () => host.querySelector("form")?.requestSubmit());
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(onComposed).toHaveBeenCalledOnce();
  });

  // Ein Screenreader liest role="alert" nur vor, wenn der Knoten neu ist; derselbe Text am selben Knoten bleibt stumm.
  it("shows the message anew each time the engine refuses again", async () => {
    commands.add.mockReturnValue(null);
    await showComposing(false);
    await send("Bitte prüfen");
    const first = host.querySelector('[role="alert"]');
    await act(async () => host.querySelector("form")?.requestSubmit());
    const second = host.querySelector('[role="alert"]');
    expect(commands.add).toHaveBeenCalledTimes(2);
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
  });

  it("takes the message away once the text changes or nothing can be sent any more", async () => {
    commands.add.mockReturnValue(null);
    await showComposing(false);
    await send("Bitte prüfen");
    await showComposing(false, true);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await showComposing(false);
    const field = await send("Bitte prüfen");
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    await type(field, "Bitte noch einmal prüfen");
    expect(host.querySelector('[role="alert"]')).toBeNull();
  });

  it("takes the message away when a comment is asked for again, which may be for another place", async () => {
    commands.add.mockReturnValue(null);
    await showComposing(false);
    const field = await send("Bitte prüfen");
    expect(host.querySelector('[role="alert"]')).not.toBeNull();
    await showComposing(false, false, 2);
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(field.value).toBe("Bitte prüfen");
  });

  it("sends once while Ctrl+Enter is held, so a refusal is not read out over and over", async () => {
    commands.add.mockReturnValue(null);
    await showComposing(false);
    const field = host.querySelector("textarea");
    if (!field) throw new Error("Kein Feld für einen Kommentar.");
    await type(field, "Bitte prüfen");
    for (const repeat of [false, true, true])
      await act(async () =>
        field.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, repeat, bubbles: true }),
        ),
      );
    expect(commands.add).toHaveBeenCalledOnce();
  });

  describe("on a cell that has a comment", () => {
    const alertText = () => host.querySelector('[role="alert"]')?.textContent;
    const show = (...comments: Comment[]) => showComposing(false, false, 1, comments);
    const refuse = async (...comments: Comment[]) => {
      commands.add.mockReturnValueOnce(null);
      commands.existing.mockReturnValueOnce("B4");
      await show(...comments);
      return send("Zweiter");
    };

    it("names the cell and shows its comment right below the field, until the text is taken", async () => {
      const comments = [commentOn("A2"), commentOn("B4")];
      const field = await refuse(...comments);
      expect(field.value).toBe("Zweiter");
      expect(alertText()).toContain("B4 hat schon einen Kommentar");
      const [first, second] = host.querySelectorAll("article");
      expect(first?.textContent).toContain("Kommentar an B4");
      expect(first?.dataset.active).toBe("true");
      expect(second?.dataset.active).toBe("false");

      commands.add.mockReturnValueOnce("");
      await send("Zweiter");
      expect(host.querySelector("article")?.textContent).toContain("Kommentar an A2");
    });

    it("says to reopen a resolved one first, and no longer once it is open", async () => {
      await refuse(commentOn("B4", true));
      expect(alertText()).toContain("Öffne ihn wieder");
      await show(commentOn("B4"));
      expect(alertText()).not.toContain("Öffne ihn wieder");
    });

    const answer = async (text: string, cell = "B4") => {
      const reply = [...host.querySelectorAll("article")]
        .find((card) => card.textContent?.includes(`Kommentar an ${cell}`))
        ?.querySelector("textarea");
      if (!reply) throw new Error("Kein Feld für eine Antwort.");
      await type(reply, text);
      await act(async () =>
        reply.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", ctrlKey: true, bubbles: true })),
      );
      expect(commands.reply).toHaveBeenLastCalledWith(cell, text);
    };
    const answered = (...texts: string[]): Comment => ({
      ...commentOn("B4"),
      replies: texts.map((text) => ({ authorId: "u2", author: "Ben", text, time: 0 })),
    });

    it("takes the message away once that comment is answered, and keeps the text", async () => {
      const field = await refuse(commentOn("B4"));
      await answer("Zweiter");
      await show(answered("Zweiter"));
      expect(alertText()).toBeUndefined();
      expect(field.value).toBe("Zweiter");
      // Die nächste Antwort ist noch unterwegs: Die Meldung kommt dafür nicht zurück.
      await answer("Dritter");
      expect(alertText()).toBeUndefined();
    });

    // Solange „Rückgängig“ auf das Relay wartet, wartet auch die Antwort (editor-core cell.ts); ist das Blatt
    // inzwischen geschützt, verwirft die Engine sie still (sdkjs cell/model/CellComment.js changeComment).
    it("keeps the message while the engine has not taken the answer", async () => {
      await refuse(answered("Ja"));
      await answer("Ja");
      await show(answered("Ja"));
      expect(alertText()).toContain("B4 hat schon einen Kommentar");
      await show(answered("Ja", "Von jemand anderem"));
      expect(alertText()).toContain("B4 hat schon einen Kommentar");
    });

    // Die Antwort wartet auf das „Rückgängig“ der vorigen und rückt danach an deren Stelle (#511).
    it("takes the message away though an earlier answer is undone meanwhile", async () => {
      await refuse(answered("Vertippt"));
      await answer("Richtig");
      expect(alertText()).toContain("B4 hat schon einen Kommentar");
      await show(answered("Richtig"));
      expect(alertText()).toBeUndefined();
    });

    it("takes the message away though the engine gets the answer without the space around it", async () => {
      await refuse(commentOn("B4"));
      await answer("  Zeile 1\n\nZeile 2 \n");
      await show(answered("Zeile 1\n\nZeile 2"));
      expect(alertText()).toBeUndefined();
    });

    it("waits for the answer on that comment, also when another one is answered meanwhile", async () => {
      await refuse(commentOn("B4"), commentOn("A2"));
      await answer("Ja");
      await answer("Nein", "A2");
      await show(commentOn("B4"), commentOn("A2"));
      expect(alertText()).toContain("B4 hat schon einen Kommentar");
      await show(answered("Ja"), commentOn("A2"));
      expect(alertText()).toBeUndefined();
    });

    it("shows in words how to reopen a resolved one", async () => {
      await show(commentOn("B4", true));
      expect(host.querySelector("article button[aria-label='Wieder öffnen']")?.textContent).toBe(
        "Wieder öffnen",
      );
    });

    it("takes the message away when that comment is gone", async () => {
      await refuse(commentOn("B4"));
      await show();
      expect(alertText()).toBeUndefined();
    });

    it("starts anew when the field is asked for again", async () => {
      const comments = [commentOn("A2"), commentOn("B4")];
      await refuse(...comments);
      await showComposing(false, false, 2, comments);
      expect(alertText()).toBeUndefined();
      expect(host.querySelector("article")?.textContent).toContain("Kommentar an A2");
    });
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
