import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommentsPanel } from "./comments-panel";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;

const commands = { add: vi.fn(), reply: vi.fn(), setResolved: vi.fn(), remove: vi.fn(), select: vi.fn() };

const onComposed = vi.fn();

const showComposing = (readOnly: boolean, locked = false) =>
  act(async () =>
    root.render(
      <CommentsPanel
        comments={[]}
        active={[]}
        commands={commands}
        readOnly={readOnly}
        locked={locked}
        composing
        request={1}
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
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("gesperrt");
    expect(onComposed).not.toHaveBeenCalled();

    await send("Bitte prüfen");
    expect(commands.add).toHaveBeenLastCalledWith("Bitte prüfen");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(onComposed).toHaveBeenCalledOnce();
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
});
