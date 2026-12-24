import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CommentsPanel } from "./comments-panel";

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
});
