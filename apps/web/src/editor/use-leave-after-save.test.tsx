import { type CoreState, createStore, initialCoreState } from "@schreibzeug/editor-core";
import {
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, createContext, useContext, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { engineLeaving, type LeaveSource, textLeaving } from "./leave-source";
import { type Leaving, useLeaveAfterSave } from "./use-leave-after-save";
import type { SaveOutcome } from "./use-text-save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Document = CoreState["document"];

const passTime = (ms = 0) => act(async () => vi.advanceTimersByTimeAsync(ms));

let root: Root;
const cleanUp: Array<() => void> = [];

beforeEach(() => {
  vi.useFakeTimers();
  root = createRoot(document.createElement("div"));
});
afterEach(async () => {
  await act(async () => root.unmount());
  for (const stop of cleanUp.splice(0)) stop();
  vi.useRealTimers();
});

type Opened = {
  source: LeaveSource | null;
  savingAtFirst: boolean;
  leaving?: Leaving;
  setSaving?: (saving: boolean) => void;
};
const OpenedContext = createContext<Opened>({ source: null, savingAtFirst: false });
const Editor = () => {
  const opened = useContext(OpenedContext);
  const [saving, setSaving] = useState(opened.savingAtFirst);
  opened.setSaving = setSaving;
  opened.leaving = useLeaveAfterSave(opened.source, saving);
  return null;
};

/** Der Editor auf seiner Seite, vom Ordner aus geöffnet. */
const openEditor = async (source: LeaveSource | null, savingAtFirst = false) => {
  const seen: Opened = { source, savingAtFirst };
  const rootRoute = createRootRoute();
  const at = (path: string, component: () => null = () => null) =>
    createRoute({ getParentRoute: () => rootRoute, path, component });
  window.history.replaceState(null, "", "/folder");
  const history = createBrowserHistory();
  cleanUp.push(history.destroy);
  const router = createRouter({
    routeTree: rootRoute.addChildren([at("/folder"), at("/edit", Editor), at("/other"), at("/login")]),
    history,
  });
  await act(async () => router.load());
  await act(async () =>
    root.render(
      <OpenedContext value={seen}>
        <RouterProvider router={router as never} />
      </OpenedContext>,
    ),
  );
  // Vor dem Ordner liegt noch etwas, damit auch mehrere Schritte zurück gehen.
  for (const path of ["/other", "/folder", "/edit"]) await act(async () => history.push(path));
  await passTime();
  const go = async (path: string, options?: { ignoreBlocker: boolean }) => {
    await act(async () => history.push(path, undefined, options));
    await passTime();
  };
  return {
    go,
    history,
    back: async () => {
      await act(async () => window.history.back());
      await passTime();
    },
    href: () => router.state.location.href,
    setSaving: (saving: boolean) => act(async () => seen.setSaving?.(saving)),
    question: () => seen.leaving?.question ?? null,
    isLeaving: () => seen.leaving?.isLeaving ?? false,
    stay: () => act(async () => seen.leaving?.stay()),
    leaveAnyway: async () => {
      await act(async () => seen.leaving?.leave());
      await passTime();
    },
  };
};

/** Ein Editor mit Engine, in den schon getippt ist; `save` ist, was aus dem Speichern wird. */
const typedInto = (save: () => Promise<boolean>, document: Partial<Document> = {}) => {
  const store = createStore<CoreState>({
    ...initialCoreState,
    document: { ...initialCoreState.document, modified: true, ...document },
  });
  const set = (changed: Partial<Document>) =>
    store.set((state) => ({ ...state, document: { ...state.document, ...changed } }));
  const setSession = (changed: Partial<CoreState["session"]>) =>
    store.set((state) => ({ ...state, session: { ...state.session, ...changed } }));
  const editor = { store, leave: vi.fn(), stay: vi.fn() };
  const saving = {
    finished: false,
    save: vi.fn(async () => {
      const isStored = await save();
      if (isStored) set({ modified: false });
      return isStored;
    }),
  };
  return { source: engineLeaving(editor, saving), editor, save: saving.save, set, setSession };
};

describe("Verlassen", () => {
  it("geht sofort, wenn alles gespeichert ist, und speichert nichts", async () => {
    const { source, save } = typedInto(async () => true, { modified: false });
    const { go, href } = await openEditor(source);
    await go("/folder");
    expect(href()).toBe("/folder");
    expect(save).not.toHaveBeenCalled();
  });

  it("speichert zuerst und geht dann dorthin, samt der Suche in der Adresse", async () => {
    const stored = Promise.withResolvers<boolean>();
    const { source, save } = typedInto(() => stored.promise);
    const { go, href, isLeaving } = await openEditor(source);
    await go("/other?q=Rechnung");
    expect(href()).toBe("/edit");
    expect(isLeaving()).toBe(true);
    await act(async () => stored.resolve(true));
    await passTime();
    expect(href()).toBe("/other?q=Rechnung");
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("speichert auch vor „Zurück“ im Browser, und „Vorwärts“ führt danach wieder ins Dokument", async () => {
    const stored = Promise.withResolvers<boolean>();
    const { source } = typedInto(() => stored.promise);
    const { back, href, history } = await openEditor(source);
    await back();
    await passTime(100);
    expect(window.location.pathname).toBe("/edit");
    await act(async () => stored.resolve(true));
    await passTime(600);
    expect(href()).toBe("/folder");
    await act(async () => history.forward());
    await passTime(100);
    expect(href()).toBe("/edit");
  });

  it("geht dorthin, wohin zuletzt jemand wollte, und nur einmal", async () => {
    const stored = Promise.withResolvers<boolean>();
    const { source, save } = typedInto(() => stored.promise);
    const { go, href } = await openEditor(source);
    await go("/folder");
    await go("/other");
    await act(async () => stored.resolve(true));
    await passTime();
    expect(href()).toBe("/other");
    expect(save).toHaveBeenCalledTimes(1);
    await go("/folder");
    await passTime(20_000);
    expect(href()).toBe("/folder");
  });

  it("wartet auf ein Speichern, das schon läuft", async () => {
    const { source, save } = typedInto(async () => true, { modified: false });
    const { go, href, setSaving } = await openEditor(source, true);
    await go("/folder");
    await passTime(3_000);
    expect(href()).toBe("/edit");
    await setSaving(false);
    await passTime();
    expect(href()).toBe("/folder");
    expect(save).not.toHaveBeenCalled();
  });

  it("speichert auch, was beim Warten dazukam", async () => {
    const answers = [Promise.withResolvers<boolean>(), Promise.withResolvers<boolean>()];
    const typed = typedInto(
      () => answers[typed.save.mock.calls.length - 1]?.promise ?? Promise.resolve(true),
    );
    const { go, href } = await openEditor(typed.source);
    await go("/folder");
    typed.set({ typing: true });
    await act(async () => answers[0]?.resolve(true));
    await passTime();
    expect(href()).toBe("/edit");
    typed.set({ typing: false });
    await act(async () => answers[1]?.resolve(true));
    await passTime();
    expect(href()).toBe("/folder");
  });

  it("speichert kein zweites Mal, nur weil das Relay das Speichern noch nicht bestätigt hat", async () => {
    const { source, save, setSession } = typedInto(async () => true);
    setSession({ seen: 3, saved: 1, ownSaved: 3, lastAuthor: "me" });
    const { go, href } = await openEditor(source);
    await go("/folder");
    expect(save).toHaveBeenCalledTimes(1);
    expect(href()).toBe("/folder");
  });

  it("fragt nicht, wenn das Relay erst nach dem Speichern bestätigt, was die Kopie schon hat", async () => {
    const { source, save, setSession } = typedInto(async () => true);
    const unsentAt = { seen: 1, cuts: 0 };
    setSession({ seen: 3, saved: 1, ownSaved: 1, unsentAt, lastAuthor: "me" });
    const { go, href } = await openEditor(source);
    await go("/folder");
    expect(save).toHaveBeenCalledTimes(1);
    expect(href()).toBe("/folder");
  });

  it("wartet, bis ein Einfügen fertig ist, und speichert dann", async () => {
    const { source, save, set } = typedInto(async () => true, { modified: false, pasting: true });
    const { go, href } = await openEditor(source);
    await go("/folder");
    expect(save).not.toHaveBeenCalled();
    expect(href()).toBe("/edit");
    // Die Engine meldet die Änderung oft erst danach.
    await act(async () => set({ pasting: false }));
    await passTime();
    expect(save).toHaveBeenCalledTimes(1);
    expect(href()).toBe("/folder");
  });

  it("speichert auch ein Einfügen, das erst während des Speicherns begann", async () => {
    const answers = [Promise.withResolvers<boolean>(), Promise.withResolvers<boolean>()];
    const typed = typedInto(
      () => answers[typed.save.mock.calls.length - 1]?.promise ?? Promise.resolve(true),
    );
    const { go, href } = await openEditor(typed.source);
    await go("/folder");
    typed.set({ pasting: true });
    await act(async () => answers[0]?.resolve(true));
    await passTime();
    expect(href()).toBe("/edit");
    await act(async () => typed.set({ pasting: false }));
    await passTime();
    expect(typed.save).toHaveBeenCalledTimes(2);
    await act(async () => answers[1]?.resolve(true));
    await passTime();
    expect(href()).toBe("/folder");
  });

  it.each([{}, { failed: true }, { ended: true }])(
    "geht sofort und speichert nichts, wenn nur andere etwas geändert haben, bei %o",
    async (state) => {
      const { source, save, setSession } = typedInto(async () => false, { modified: false, ...state });
      setSession({ seen: 5, saved: 3, ownUpTo: 2, lastAuthor: "other" });
      const { go, href, question } = await openEditor(source);
      await go("/folder");
      expect([href(), question()]).toEqual(["/folder", null]);
      expect(save).not.toHaveBeenCalled();
    },
  );

  it("speichert das Eigene auch, wenn danach noch jemand anderes etwas geändert hat", async () => {
    const { source, save, setSession } = typedInto(async () => true, { modified: false });
    setSession({ seen: 5, saved: 3, ownUpTo: 4, lastAuthor: "other" });
    const { go, href } = await openEditor(source);
    await go("/folder");
    expect(save).toHaveBeenCalledTimes(1);
    expect(href()).toBe("/folder");
  });

  it("führt aus dem nächsten Editor nicht weg, wenn dieser vor dem Speichern zu ihm gewechselt hat", async () => {
    const stored = Promise.withResolvers<boolean>();
    const { go, href } = await openEditor(typedInto(() => stored.promise).source);
    await go("/folder");
    // Wie der Wechsel zu einer Kopie (text-page.tsx).
    await go("/other", { ignoreBlocker: true });
    await act(async () => stored.resolve(true));
    await passTime(20_000);
    expect(href()).toBe("/other");
  });

  it.each([{ steps: [-1, -1, -1] }, { steps: [-2, -1] }, { steps: [-1, 1, -1] }])(
    "führt nach $steps in einem Zug und „Bleiben“ mit dem nächsten „Zurück“ in den Ordner",
    async ({ steps }) => {
      const server = { isAccepting: false };
      const { source } = typedInto(async () => server.isAccepting);
      const { back, href, question, stay } = await openEditor(source);
      await act(async () => {
        for (const step of steps) window.history.go(step);
        await vi.advanceTimersByTimeAsync(0);
      });
      // Erst muss die Adresse wieder stimmen: Ein „Zurück“ davor ginge im Berichtigen unter.
      expect(question()).toBeNull();
      await passTime(200);
      expect(question()).toBe("failed");
      expect(window.location.pathname).toBe("/edit");
      await stay();
      server.isAccepting = true;
      await back();
      await passTime(200);
      expect([href(), window.location.pathname]).toEqual(["/folder", "/folder"]);
    },
  );

  it("fragt auch bei einem Speichern, das schon zu lange läuft, erst, wenn die Adresse wieder stimmt", async () => {
    const stored = Promise.withResolvers<boolean>();
    const { back, go, href, question, stay } = await openEditor(typedInto(() => stored.promise).source);
    await go("/folder");
    await passTime(10_000);
    await stay();
    await act(async () => {
      for (const step of [-1, -1, -1]) window.history.go(step);
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(question()).toBeNull();
    await passTime(200);
    expect(question()).toBe("slow");
    await stay();
    await act(async () => stored.resolve(true));
    await passTime();
    await back();
    await passTime(200);
    expect([href(), window.location.pathname]).toEqual(["/folder", "/folder"]);
  });

  it("hält niemanden auf, der zur Anmeldung muss, und bleibt dann dort", async () => {
    const stored = Promise.withResolvers<boolean>();
    const { go, href } = await openEditor(typedInto(() => stored.promise).source);
    await go("/folder");
    await go("/login");
    expect(href()).toBe("/login");
    await act(async () => stored.resolve(true));
    await passTime(20_000);
    expect(href()).toBe("/login");
  });

  it("hält eine neue Eintragung derselben Adresse nicht für Gehen", async () => {
    const { source, save } = typedInto(async () => true);
    const { history, isLeaving } = await openEditor(source);
    await act(async () => history.replace("/edit"));
    await passTime();
    expect(isLeaving()).toBe(false);
    expect(save).not.toHaveBeenCalled();
  });
});

describe("Verlassen, wenn es nicht zu speichern ist", () => {
  it("fragt; wer bleibt, bleibt, und wer ohne Speichern geht, kommt hinaus", async () => {
    const { source, save, editor } = typedInto(async () => false);
    const { go, href, question, stay, leaveAnyway } = await openEditor(source);
    await go("/folder");
    expect(question()).toBe("failed");
    expect(editor.leave).toHaveBeenCalled();
    await stay();
    expect(question()).toBeNull();
    expect(editor.stay).toHaveBeenCalledTimes(1);
    await passTime(20_000);
    expect(href()).toBe("/edit");
    await go("/other");
    expect(save).toHaveBeenCalledTimes(2);
    expect(question()).toBe("failed");
    await leaveAnyway();
    expect(href()).toBe("/other");
  });

  it.each([{ failed: true }, { ended: true }])("speichert nie bei %o und fragt gleich", async (state) => {
    const { source, save } = typedInto(async () => true, state);
    const { go, question } = await openEditor(source);
    await go("/folder");
    expect(question()).toBe("failed");
    expect(save).not.toHaveBeenCalled();
  });

  it("geht, sobald die Engine beim Einfügen ausfällt: Das Eingefügte kommt nicht mehr", async () => {
    const { source, save, set } = typedInto(async () => true, { modified: false, pasting: true });
    const { go, href } = await openEditor(source);
    await go("/folder");
    await act(async () => set({ failed: true }));
    await passTime();
    expect(href()).toBe("/folder");
    expect(save).not.toHaveBeenCalled();
  });

  it("fragt nach zehn Sekunden und geht doch noch, wenn das Speichern dann gelingt", async () => {
    const stored = Promise.withResolvers<boolean>();
    const { go, href, question } = await openEditor(typedInto(() => stored.promise).source);
    await go("/folder");
    await passTime(9_000);
    expect(question()).toBeNull();
    await passTime(1_000);
    expect(question()).toBe("slow");
    await act(async () => stored.resolve(true));
    await passTime();
    expect(href()).toBe("/folder");
  });

  it("wartet kein zweites Mal zehn Sekunden auf dasselbe Speichern", async () => {
    const stored = Promise.withResolvers<boolean>();
    const { go, href, question, stay } = await openEditor(typedInto(() => stored.promise).source);
    await go("/folder");
    await passTime(10_000);
    await stay();
    await go("/folder");
    expect(question()).toBe("slow");
    await stay();
    await act(async () => stored.resolve(true));
    await passTime(20_000);
    expect(href()).toBe("/edit");
  });

  it("geht nach dem zweiten Speichern, wenn die Engine nur wegen des schweigenden Relays offen bleibt", async () => {
    const typed = typedInto(async () => true);
    typed.save.mockImplementation(async () => true);
    typed.setSession({ silent: true });
    const { go, href } = await openEditor(typed.source);
    await go("/folder");
    expect(typed.save).toHaveBeenCalledTimes(2);
    expect(href()).toBe("/folder");
  });

  it("geht nach dem zweiten Speichern auch, wenn die Verbindung beim Senden abriss und noch neu versucht wird", async () => {
    // Bis das Relay antwortet, nennt die Engine das Dokument geändert (word/api.js isDocumentModified).
    const typed = typedInto(async () => true, { connected: false });
    typed.save.mockImplementation(async () => true);
    const { go, href, question } = await openEditor(typed.source);
    await go("/folder");
    expect(typed.save).toHaveBeenCalledTimes(2);
    expect(question()).toBeNull();
    expect(href()).toBe("/folder");
  });

  it("fragt, statt immer weiter zu speichern, wenn etwas offen bleibt", async () => {
    // Etwa eine angefangene Formel: Die Kopie gelingt, aber ohne sie.
    const { source, save } = typedInto(async () => true, { typing: true });
    const { go, question } = await openEditor(source);
    await go("/folder");
    expect(question()).toBe("failed");
    expect(save).toHaveBeenCalledTimes(2);
  });
});

describe("Verlassen einer Textdatei", () => {
  const text = (outcome: SaveOutcome, conflict = false) => {
    const save = vi.fn(async () => outcome);
    const editor = { state: () => ({ modified: true }) } as never;
    return { save, source: textLeaving(editor, { save, bases: () => ["a"], conflict }) };
  };

  it("überlässt dem Dialog zum Konflikt die Frage, wenn das Speichern ihn öffnet", async () => {
    const { go, href, question, isLeaving } = await openEditor(text("asked").source);
    await go("/folder");
    expect([href(), question(), isLeaving()]).toEqual(["/edit", null, false]);
  });

  it("sagt dem Editor nur dann, dass sein Text verworfen ist, wenn die Person ohne Speichern geht", async () => {
    const onDiscard = vi.fn();
    const saved = await openEditor({
      ...text("stored").source,
      isTypedOn: () => false,
      onDiscard,
    } as LeaveSource);
    await saved.go("/folder");
    expect(saved.href()).toBe("/folder");
    expect(onDiscard).not.toHaveBeenCalled();
    const failed = await openEditor({ ...text("failed").source, onDiscard } as LeaveSource);
    await failed.go("/folder");
    expect(onDiscard).not.toHaveBeenCalled();
    await failed.leaveAnyway();
    expect(failed.href()).toBe("/folder");
    expect(onDiscard).toHaveBeenCalledTimes(1);
  });

  it("fragt gleich, wenn der Konflikt schon bekannt ist", async () => {
    const { source, save } = text("asked", true);
    const { go, question } = await openEditor(source);
    await go("/folder");
    expect(question()).toBe("failed");
    expect(save).not.toHaveBeenCalled();
  });
});
