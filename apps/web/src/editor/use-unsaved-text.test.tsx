import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterContextProvider,
} from "@tanstack/react-router";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUnsavedText } from "./use-unsaved-text";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Editor = NonNullable<Parameters<typeof useUnsavedText>[0]>;

const FORM = { encoding: "utf-8", bom: false, lineEnding: "lf" } as const;
const bases = () => ["alt"];
const onOpened = vi.fn();
const onSignedOut = vi.fn();
const typed = { text: "nur hier" };
const editor = { state: () => ({ modified: true }), text: () => typed.text } as Editor;

const rootRoute = createRootRoute();
const at = (path: string) => createRoute({ getParentRoute: () => rootRoute, path });
const routeTree = rootRoute.addChildren([at("/edit"), at("/login"), at("/folder")]);
const createTestRouter = () =>
  createRouter({ routeTree, history: createMemoryHistory({ initialEntries: ["/edit"] }) });

let root: Root;
let router: ReturnType<typeof createTestRouter>;
const hook: { discard?: () => void } = {};
const Opened = ({ editor }: { editor: Editor | null }) => {
  hook.discard = useUnsavedText(editor, FORM, { unsure: false, bases }, { onOpened, onSignedOut });
  return null;
};
const show = (editor: Editor | null) =>
  act(async () =>
    root.render(
      <RouterContextProvider router={router as never}>
        <Opened editor={editor} />
      </RouterContextProvider>,
    ),
  );
/** Der Weg führt nach `path`, und der Editor geht zu. */
const closeAt = async (path: string) => {
  await act(async () => router.history.push(path));
  await act(async () => router.load());
  await act(async () => root.render(null));
};

describe("useUnsavedText", () => {
  beforeEach(async () => {
    vi.clearAllMocks();
    typed.text = "nur hier";
    router = createTestRouter();
    await router.load();
    root = createRoot(document.createElement("div"));
  });
  afterEach(() => act(async () => root.unmount()));

  it("meldet erst, wenn der Editor steht, dass er den wartenden Text hat (#762)", async () => {
    await show(null);
    expect(onOpened).not.toHaveBeenCalled();
    await show(editor);
    expect(onOpened).toHaveBeenCalledTimes(1);
  });

  it("gibt beim Weg zur Anmeldung ab, was nicht gespeichert ist, sonst nicht", async () => {
    await show(editor);
    await closeAt("/folder");
    expect(onSignedOut).not.toHaveBeenCalled();
    await show(editor);
    await closeAt("/login");
    expect(onSignedOut).toHaveBeenCalledWith({ text: "nur hier", form: FORM, bases: ["alt"] });
  });

  it("gibt nicht ab, was die Person gerade verworfen hat, aber was sie danach noch tippt (#762)", async () => {
    await show(editor);
    hook.discard?.();
    await closeAt("/login");
    expect(onSignedOut).not.toHaveBeenCalled();
    await act(async () => router.history.push("/edit"));
    await show(editor);
    hook.discard?.();
    typed.text = "nur hier, und mehr";
    await closeAt("/login");
    expect(onSignedOut).toHaveBeenCalledWith(expect.objectContaining({ text: "nur hier, und mehr" }));
  });
});
