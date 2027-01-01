import { type CoreState, createStore, initialCoreState } from "@schreibzeug/editor-core";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, createContext, useContext } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { engineLeaving, type LeaveSource, textLeaving } from "./leave-source";
import { type Leaving, useLeaveAfterSave } from "./use-leave-after-save";
import { useSaveBeforeClose } from "./use-save-before-close";
import type { SaveOutcome } from "./use-text-save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const desktop = window as { schreibzeugDesktop?: unknown; schreibzeugMayClose?: () => unknown };

let root: Root;
type Opened = { source: LeaveSource | null; saving: boolean };
const OpenedContext = createContext<Opened>({ source: null, saving: false });
const shown: { leaving?: Leaving } = {};
const Editor = () => {
  const { source, saving } = useContext(OpenedContext);
  const leaving = useLeaveAfterSave(source, saving);
  useSaveBeforeClose(leaving);
  shown.leaving = leaving;
  return null;
};

/** Der Editor auf seiner Seite; die Startseite ist die Dateiliste. */
const list = { loads: Promise.resolve() };
const createPages = () => {
  const rootRoute = createRootRoute();
  const at = (path: string, component: () => null, beforeLoad = async () => {}) =>
    createRoute({ getParentRoute: () => rootRoute, path, component, beforeLoad });
  return createRouter({
    routeTree: rootRoute.addChildren([
      at(
        "/",
        () => null,
        () => list.loads,
      ),
      at("/edit", Editor),
    ]),
    history: createMemoryHistory({ initialEntries: ["/edit"] }),
  });
};
let pages: ReturnType<typeof createPages>;
const show = async (source: LeaveSource | null, saving = false) => {
  await act(async () =>
    root.render(
      <OpenedContext value={{ source, saving }}>
        <RouterProvider router={pages as never} />
      </OpenedContext>,
    ),
  );
};
const path = () => pages.state.location.pathname;

/** Die Frage der Desktop-App (asking.rs), auch nachdem ein Speichern angekommen ist. */
const mayClose = async () => {
  await act(async () => {});
  return desktop.schreibzeugMayClose?.();
};

/** Ein Dokument mit Ungespeichertem; `stored` beantwortet das Speichern. */
const typedDocument = () => {
  const stored = Promise.withResolvers<boolean>();
  const store = createStore<CoreState>({
    ...initialCoreState,
    document: { ...initialCoreState.document, modified: true },
  });
  const save = vi.fn(async () => {
    const isStored = await stored.promise;
    if (isStored) store.set((state) => ({ ...state, document: { ...state.document, modified: false } }));
    return isStored;
  });
  const leave = vi.fn();
  const stay = vi.fn();
  const source = engineLeaving({ store, leave, stay }, { finished: false, save });
  const type = () => store.set((state) => ({ ...state, document: { ...state.document, modified: true } }));
  return { source, save, stored, type, leave, stay };
};

/** Die Desktop-App schließt Fenster ohne `beforeunload`: Vorher fragt sie die Seite (#728). */
describe("Schließen in der Desktop-App", () => {
  beforeEach(async () => {
    desktop.schreibzeugDesktop = true;
    root = createRoot(document.createElement("div"));
    pages = createPages();
    await act(async () => pages.load());
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    delete desktop.schreibzeugDesktop;
  });

  it("speichert auf die erste Frage und gibt das Fenster danach frei", async () => {
    const { source, save, stored } = typedDocument();
    await show(source);
    expect(save).not.toHaveBeenCalled();
    expect(await mayClose()).toBe(false);
    expect(await mayClose()).toBe(false);
    stored.resolve(true);
    expect(await mayClose()).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("speichert bei der nächsten Frage wieder, wenn das Fenster doch offen blieb", async () => {
    const text = { modified: true };
    const save = vi.fn(async (): Promise<SaveOutcome> => {
      text.modified = false;
      return "stored";
    });
    const editor = { state: () => text } as Parameters<typeof textLeaving>[0];
    await show(textLeaving(editor, { save, bases: () => ["a"], conflict: false }));
    expect(await mayClose()).toBe(false);
    expect(await mayClose()).toBe(true);
    text.modified = true;
    expect(await mayClose()).toBe(false);
    expect(await mayClose()).toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("speichert wieder, wenn das Speichern erst nach der letzten Frage ankam und das Fenster offen blieb", async () => {
    vi.useFakeTimers({ toFake: ["performance", "Date", "setTimeout", "clearTimeout"] });
    try {
      const { source, save, stored, type } = typedDocument();
      await show(source);
      // Die Frist der App läuft ab, sie fragt nicht mehr; die Person bleibt auf die Rückfrage des Browsers hin.
      expect(await mayClose()).toBe(false);
      stored.resolve(true);
      await act(async () => {});
      vi.advanceTimersByTime(60_000);
      type();
      expect(await mayClose()).toBe(false);
      expect(await mayClose()).toBe(true);
      expect(save).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("speichert auch eine Textdatei, von der der Server nichts weiß", async () => {
    const text = { modified: true };
    const save = vi.fn(async (): Promise<SaveOutcome> => {
      text.modified = false;
      return "stored";
    });
    const editor = { state: () => text } as Parameters<typeof textLeaving>[0];
    await show(textLeaving(editor, { save, bases: () => ["a"], conflict: false }));
    expect(await mayClose()).toBe(false);
    expect(await mayClose()).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("gibt das Fenster sofort frei, wenn nichts offen ist oder die Person nur zusieht", async () => {
    await show(null);
    expect(await mayClose()).toBe(true);
  });

  it("wartet auf ein Speichern, das schon läuft", async () => {
    await show(null, true);
    expect(await mayClose()).toBe(false);
    await show(null, false);
    expect(await mayClose()).toBe(true);
  });

  it("wartet auf ein laufendes Speichern, bis es ankommt, auch wenn sonst nichts offen ist", async () => {
    await show(null, true);
    expect(await mayClose()).toBe(false);
    expect(await mayClose()).toBe(false);
    await show(null, false);
    expect(await mayClose()).toBe(true);
  });

  it("sagt dem Editor, dass jemand geht, und danach, dass er vielleicht doch bleibt", async () => {
    const { source, stored, leave, stay } = typedDocument();
    await show(source);
    expect(await mayClose()).toBe(false);
    expect(leave).toHaveBeenCalledTimes(1);
    expect(stay).not.toHaveBeenCalled();
    stored.resolve(true);
    expect(await mayClose()).toBe(true);
    expect(stay).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["scheitert", ({ stored }: ReturnType<typeof typedDocument>) => stored.resolve(false)],
    ["wirft", ({ stored }: ReturnType<typeof typedDocument>) => stored.reject(new Error("Keine Antwort."))],
  ])("fragt, wenn das Speichern %s, und hält das Fenster solange auf (#744)", async (_how, fail) => {
    const document = typedDocument();
    const { source, save } = document;
    await show(source);
    expect(await mayClose()).toBe(false);
    fail(document);
    expect(await mayClose()).toBe("asking");
    expect(await mayClose()).toBe("asking");
    expect(shown.leaving?.question).toBe("failed");
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("lässt nach „Ohne Speichern schließen“ das Dokument los und gibt das Fenster frei (#744)", async () => {
    const { source, save, stored } = typedDocument();
    await show(source);
    await mayClose();
    stored.resolve(false);
    expect(await mayClose()).toBe("asking");
    await act(async () => shown.leaving?.leave());
    // Der Editor ist zu: Der Server wartet nicht mehr auf ihn, und keine Seite hält das Fenster.
    expect(path()).toBe("/");
    expect(await mayClose()).toBeUndefined();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("fragt nach „Ohne Speichern“ nicht noch einmal, solange die Dateiliste lädt, und hält dann nichts mehr auf (#744)", async () => {
    vi.useFakeTimers({ toFake: ["performance", "Date", "setTimeout", "clearTimeout"] });
    // Ohne Netz kommt die Antwort auf die Frage nach der Sitzung nie (router.tsx).
    list.loads = new Promise(() => {});
    try {
      const { source, save, stored } = typedDocument();
      await show(source);
      await mayClose();
      stored.resolve(false);
      expect(await mayClose()).toBe("asking");
      await act(async () => shown.leaving?.leave());
      expect(await mayClose()).toBe(false);
      await act(async () => vi.advanceTimersByTimeAsync(2_000));
      expect(await mayClose()).toBe(true);
      expect(shown.leaving?.question).toBeNull();
      expect(save).toHaveBeenCalledTimes(1);
    } finally {
      list.loads = Promise.resolve();
      vi.useRealTimers();
    }
  });

  it("sagt nach „Bleiben“, dass das Fenster offen bleibt, auch wenn zwei fragen; später speichert es wieder (#744)", async () => {
    vi.useFakeTimers({ toFake: ["performance", "Date", "setTimeout", "clearTimeout"] });
    try {
      const { source, save, stored } = typedDocument();
      await show(source);
      await mayClose();
      stored.resolve(false);
      expect(await mayClose()).toBe("asking");
      await act(async () => shown.leaving?.stay());
      expect(path()).toBe("/edit");
      // Das Fenster und das Ende der App fragen beide.
      expect(await mayClose()).toBe("stays");
      expect(await mayClose()).toBe("stays");
      expect(shown.leaving?.question).toBeNull();
      vi.advanceTimersByTime(5_000);
      expect(await mayClose()).toBe(false);
      expect(await mayClose()).toBe("asking");
      expect(save).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("bleibt offen, wenn eine Textdatei inzwischen anders gespeichert ist: Dann fragt der Konfliktdialog (#744)", async () => {
    const editor = { state: () => ({ modified: true }) } as Parameters<typeof textLeaving>[0];
    const save = vi.fn(async (): Promise<SaveOutcome> => "asked");
    await show(textLeaving(editor, { save, bases: () => ["a"], conflict: false }));
    expect(await mayClose()).toBe(false);
    expect(await mayClose()).toBe("stays");
    expect(shown.leaving?.question).toBeNull();
  });

  it("unterscheidet ein langsames Speichern von einem gescheiterten: Darauf wartet das Ende der App nicht (#744)", async () => {
    vi.useFakeTimers({ toFake: ["performance", "Date", "setTimeout", "clearTimeout"] });
    try {
      const { source, stored } = typedDocument();
      await show(source);
      expect(await mayClose()).toBe(false);
      await act(async () => vi.advanceTimersByTimeAsync(10_000));
      expect(await mayClose()).toBe("slow");
      stored.resolve(true);
      expect(await mayClose()).toBe(true);
      expect(path()).toBe("/edit");
    } finally {
      vi.useRealTimers();
    }
  });

  it("beantwortet die Frage auch, wenn schon jemand geht, und fragt nach „Bleiben“ nicht noch einmal (#744)", async () => {
    const { source, save, stored } = typedDocument();
    await show(source);
    await act(async () => pages.history.push("/"));
    expect(await mayClose()).toBe(false);
    stored.resolve(false);
    expect(await mayClose()).toBe("asking");
    await act(async () => shown.leaving?.stay());
    expect(await mayClose()).toBe("stays");
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("beantwortet die Frage nur, solange der Editor offen ist, und nicht im Browser", async () => {
    await show(null);
    await act(async () => root.render(null));
    expect(desktop.schreibzeugMayClose).toBeUndefined();
    delete desktop.schreibzeugDesktop;
    await show(null);
    expect(desktop.schreibzeugMayClose).toBeUndefined();
  });
});
