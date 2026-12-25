import { type CoreState, createStore, initialCoreState, type Store } from "@schreibzeug/editor-core";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, createContext, useContext } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useStayWhileWaiting } from "./use-stay-while-waiting";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
afterEach(() => act(async () => roots.splice(0).forEach((root) => void root.unmount())));

const pastingIs = (pasting: boolean) => (state: CoreState) => ({
  ...state,
  document: { ...state.document, pasting },
});

type Open = { store: Store<CoreState> | null; save: () => Promise<boolean> };
const OpenContext = createContext<Open>({ store: null, save: async () => true });
const Editor = () => {
  const { store, save } = useContext(OpenContext);
  useStayWhileWaiting(store, save);
  return "Editor";
};

/** Der Editor auf seiner Seite, mitten im Einfügen. */
const openEditor = async (save: () => Promise<boolean>) => {
  const store = createStore<CoreState>(pastingIs(true)(initialCoreState));
  const rootRoute = createRootRoute();
  const at = (path: string, component: () => string) =>
    createRoute({ getParentRoute: () => rootRoute, path, component });
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      at("/file", Editor),
      at("/folder", () => "Ordner"),
      at("/other", () => "Andere"),
      at("/login", () => "Anmelden"),
    ]),
    history: createMemoryHistory({ initialEntries: ["/file"] }),
  });
  const host = document.createElement("div");
  const root = createRoot(host);
  roots.push(root);
  await act(async () =>
    root.render(
      <OpenContext value={{ store, save }}>
        <RouterProvider router={router as never} />
      </OpenContext>,
    ),
  );
  const goTo = (path: string) =>
    act(async () => {
      router.history.push(path);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  const finishPasting = () =>
    act(async () => {
      store.set(pastingIs(false));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  const change = (document: Partial<CoreState["document"]>) =>
    act(async () => {
      store.set((state) => ({ ...state, document: { ...state.document, ...document } }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  const fail = () =>
    act(async () => {
      store.set((state) => ({ ...state, document: { ...state.document, failed: true } }));
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  return { host, goTo, finishPasting, change, fail, router };
};

it("leaves only once the pasted content is in the document and stored", async () => {
  const save = vi.fn(async () => true);
  const { host, goTo, finishPasting } = await openEditor(save);
  await goTo("/folder");
  expect(host.textContent).toBe("Editor");
  expect(save).not.toHaveBeenCalled();
  await finishPasting();
  expect(save).toHaveBeenCalledTimes(1);
  expect(host.textContent).toBe("Ordner");
});

it("waits for typed text as well, and stays if that text did not get into the document", async () => {
  const save = vi.fn(async () => true);
  const { host, goTo, change } = await openEditor(save);
  await change({ pasting: false, textWaiting: true });
  await goTo("/folder");
  expect(host.textContent).toBe("Editor");
  await change({ textWaiting: false, textLeftOut: ["ein Satz"] });
  expect(host.textContent).toBe("Editor");
  expect(save).not.toHaveBeenCalled();

  const free = await openEditor(save);
  await free.change({ pasting: false, textWaiting: true });
  await free.goTo("/folder");
  await free.change({ textWaiting: false });
  expect(free.host.textContent).toBe("Ordner");
  expect(save).toHaveBeenCalledTimes(1);
});

it("stays when it could not be stored, and lets go the next time", async () => {
  const { host, goTo, finishPasting } = await openEditor(async () => false);
  await goTo("/folder");
  await finishPasting();
  expect(host.textContent).toBe("Editor");
  await goTo("/folder");
  expect(host.textContent).toBe("Ordner");
});

it("leaves at once when the engine has failed, and as soon as it fails while someone waits", async () => {
  const save = vi.fn(async () => false);
  const failed = await openEditor(save);
  await failed.fail();
  await failed.goTo("/folder");
  expect(failed.host.textContent).toBe("Ordner");

  const waiting = await openEditor(save);
  await waiting.goTo("/folder");
  expect(waiting.host.textContent).toBe("Editor");
  await waiting.fail();
  expect(waiting.host.textContent).toBe("Ordner");
  expect(save).not.toHaveBeenCalled();
});

it("stays on the sign-in page when the session ends while it saves", async () => {
  const saving: Array<(isSaved: boolean) => void> = [];
  const { host, goTo, finishPasting } = await openEditor(() => new Promise((done) => saving.push(done)));
  await goTo("/folder");
  await finishPasting();
  await goTo("/login");
  await act(async () => {
    saving[0]?.(true);
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  expect(host.textContent).toBe("Anmelden");
});

it("keeps what the address asks for, such as a search", async () => {
  const { goTo, finishPasting, router } = await openEditor(async () => true);
  await goTo("/other?q=Rechnung");
  await finishPasting();
  expect(router.state.location.href).toBe("/other?q=Rechnung");
});

it("does not hold up someone whose session has ended", async () => {
  const { host, goTo } = await openEditor(async () => false);
  await goTo("/login");
  expect(host.textContent).toBe("Anmelden");
});
