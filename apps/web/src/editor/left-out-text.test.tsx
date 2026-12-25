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
import { DocumentFocusProvider, useDocumentFocus } from "../ui/return-focus";
import { LeftOutText } from "./left-out-text";
import { type LeftOutStore, useLeftOutText } from "./use-left-out-text";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const roots: Root[] = [];
afterEach(() => act(async () => roots.splice(0).forEach((root) => void root.unmount())));

const settled = () => new Promise((resolve) => setTimeout(resolve, 20));

type Open = { store: Store<CoreState>; reload: () => void; focusDocument: () => void };
const OpenContext = createContext<Open | null>(null);

/** Der Hinweis und „Neu laden“ wie nach einem Ausfall. */
const Editor = () => {
  const { store, reload, focusDocument } = useContext(OpenContext) as Open;
  const leftOut = useLeftOutText(store as LeftOutStore);
  useDocumentFocus(focusDocument);
  return (
    <>
      <LeftOutText {...leftOut} />
      <button type="button" onClick={leftOut.before(reload)}>
        Neu laden
      </button>
    </>
  );
};

const openEditor = async () => {
  const store = createStore<CoreState>(initialCoreState);
  const reload = vi.fn();
  const focusDocument = vi.fn();
  const rootRoute = createRootRoute();
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      createRoute({ getParentRoute: () => rootRoute, path: "/file", component: Editor }),
      createRoute({ getParentRoute: () => rootRoute, path: "/folder", component: () => "Ordner" }),
    ]),
    history: createMemoryHistory({ initialEntries: ["/file"] }),
  });
  const host = document.createElement("div");
  document.body.replaceChildren(host);
  const root = createRoot(host);
  roots.push(root);
  await act(async () =>
    root.render(
      <DocumentFocusProvider>
        <OpenContext value={{ store, reload, focusDocument }}>
          <RouterProvider router={router as never} />
        </OpenContext>
      </DocumentFocusProvider>,
    ),
  );
  const leaveOut = (textLeftOut: string[]) =>
    act(async () => store.set((state) => ({ ...state, document: { ...state.document, textLeftOut } })));
  const click = (name: string) =>
    act(async () => {
      // Der Dialog hängt am Ende der Seite.
      const buttons = [...document.querySelectorAll("button")];
      const named = buttons.filter(
        (each) => each.getAttribute("aria-label") === name || each.textContent === name,
      );
      named.at(-1)?.focus();
      named.at(-1)?.click();
      await settled();
    });
  const goTo = (path: string) =>
    act(async () => {
      router.history.push(path);
      await settled();
    });
  return { host, store, reload, focusDocument, leaveOut, click, goTo };
};

it("keeps the text until the person discards it, then gives the focus back to the document", async () => {
  const { host, leaveOut, click, focusDocument } = await openEditor();
  expect(host.querySelector('[data-region="left-out"]')).toBeNull();
  await leaveOut(["eins"]);
  const alert = host.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("Dieser Text kam nicht ins Dokument");
  await leaveOut(["eins", "zwei"]);
  // Neu, sonst sagte ein Screenreader den zweiten Text nicht an.
  expect(host.querySelector('[role="alert"]')).not.toBe(alert);
  expect(host.querySelector('[role="group"]')?.textContent).toBe("eins\nzwei");
  await click("Text verwerfen");
  expect(host.querySelector('[data-region="left-out"]')).toBeNull();
  expect(focusDocument).toHaveBeenCalled();
});

it("asks before leaving or reloading takes the text away", async () => {
  const { host, leaveOut, click, goTo, reload } = await openEditor();
  await leaveOut(["eins"]);
  await click("Neu laden");
  expect(reload).not.toHaveBeenCalled();
  await click("Abbrechen");
  await goTo("/folder");
  expect(host.querySelector('[role="group"]')?.textContent).toBe("eins");
  await click("Abbrechen");
  expect(host.querySelector('[role="group"]')?.textContent).toBe("eins");
  await goTo("/folder");
  await click("Text verwerfen");
  expect(host.textContent).toBe("Ordner");
});

it("reloads at once when there is no such text", async () => {
  const { click, reload } = await openEditor();
  await click("Neu laden");
  expect(reload).toHaveBeenCalledTimes(1);
});
