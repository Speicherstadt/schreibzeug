import { describe, expect, it, vi } from "vitest";
import type { Convert, MediaFiles } from "../src/converter";
import { hasUnsavedChanges } from "../src/core-state";
import { convertForEngine } from "../src/document";
import { SEND_TIMEOUT_MS } from "../src/send-pending";
import { AUTOSAVE_DELAY, autosaveDelay } from "../src/session-progress";
import { openWordDocument, type WordEditor } from "../src/word";
import { createFakeEngine } from "./fake-engine";

const docx = new Uint8Array([80, 75, 3, 4, 1, 2, 3]);
const binary = new Uint8Array([68, 79, 67, 89]);
const savedDocx = new Uint8Array([80, 75, 9, 9]);
const logo = new Uint8Array([137, 80, 78, 71]);

type Conversion = {
  bytes: Uint8Array;
  from: string;
  to: string;
  media?: Record<string, Uint8Array> | undefined;
};

const fakeConverter = () => {
  const conversions: Conversion[] = [];
  const convert: Convert = async (bytes, from, to, media) => {
    conversions.push({ bytes, from, to, media });
    return {
      bytes: from === "docx" ? binary : savedDocx,
      media: from === "docx" ? { "image1.png": logo } : {},
    };
  };
  return { convert, conversions };
};

const optionsWith = (convert: Convert, extra: Partial<Parameters<typeof openWordDocument>[1]> = {}) => ({
  bytes: docx,
  title: "Angebot.docx",
  user: { id: "u1", name: "Tristan" },
  convert,
  ...extra,
});

/** An asc_CSelectedObject of the given c_oAscTypeSelectElement type. */
const selected = (type: number) => ({ asc_getObjectType: () => type });

/** Lets the conversion promise settle, so the engine API exists. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const openReady = async () => {
  const engine = createFakeEngine();
  const converter = fakeConverter();
  const opening = openWordDocument(engine.window, optionsWith(converter.convert));
  await flush();
  engine.api().emit("asc_onDocumentContentReady");
  return { engine, converter, editor: await opening };
};

/** A channel that records what is sent; the test plays the relay for observers, not the engine. */
const testChannel = () => {
  const sent: string[] = [];
  const observers = new Set<(json: string) => void>();
  return {
    sent,
    relay: (message: object) => {
      for (const observer of observers) observer(JSON.stringify(message));
    },
    channel: {
      baseVersion: 1,
      key: "key-1",
      send: (json: string) => {
        sent.push(json);
      },
      listen: () => () => {},
      observe: (observer: (json: string) => void) => {
        observers.add(observer);
        return () => observers.delete(observer);
      },
      rejoin: () => {},
      close: () => {},
    },
  };
};

const openShared = async (options: { mode?: "view" } = {}) => {
  const engine = createFakeEngine();
  Object.assign(engine.window, { URL: { createObjectURL: () => "blob:document" }, Blob, JSON });
  const converter = fakeConverter();
  const relay = testChannel();
  const opening = openWordDocument(
    engine.window,
    optionsWith(converter.convert, {
      ...options,
      collaboration: { channel: relay.channel, documentId: "file-1" },
    }),
  );
  await flush();
  engine.api().emit("asc_onDocumentContentReady");
  return { engine, relay, editor: await opening };
};

describe("openWordDocument in a shared session", () => {
  it("leaves offline mode: the document has the file's id and a blob URL, and edits fast", async () => {
    const { engine } = await openShared();
    expect(engine.api().docInfo).toMatchObject({ Id: "file-1", Url: "blob:document", CoEditingMode: "fast" });
    expect(engine.api().calls.some(([name]) => name === "asc_openDocumentFromBytes")).toBe(false);
  });

  it("richtet sich nur einmal ein, auch wenn sich die Datei im selben Rahmen neu öffnet (cell-reopen.ts)", async () => {
    const { engine } = await openShared();
    const before = engine.api().calls.length;
    engine.api().emit("asc_onDocumentContentReady");
    expect(engine.api().calls.slice(before)).toEqual([]);
  });

  it("gives the engine a socket.io stand-in", async () => {
    const { engine } = await openShared();
    expect(typeof engine.window.io).toBe("function");
  });

  it("says with a save who saves: the id of the last join the relay accepted", async () => {
    const { relay, editor } = await openShared();
    relay.relay({ type: "auth", result: 1, sessionId: "id-1" });
    relay.relay({ type: "auth", result: 1, sessionId: "id-2" });
    expect((await editor.save()).session).toMatchObject({ member: "id-2" });
  });

  it("follows the change log and says which session a save comes from and how much it holds", async () => {
    const { relay, editor } = await openShared();
    relay.relay({ type: "authChanges", changes: ["a", "b"] });
    relay.relay({ type: "unSaveLock", index: 2, syncChangesIndex: 3 });
    expect(editor.store.get().session).toMatchObject({ seen: 3, saved: 0, cuts: 0, lastAuthor: "me" });
    expect(hasUnsavedChanges(editor.store.get())).toBe(true);

    const saved = await editor.save();
    expect(saved).toMatchObject({ seen: 3, session: { baseVersion: 1, index: 3, key: "key-1" } });
    relay.relay({ type: "saveChanges", changes: [], syncChangesIndex: 4 });
    const sent = relay.sent.length;
    editor.markSaved(saved);
    expect(relay.sent.length).toBe(sent); // the upload tells the relay, not a message

    relay.relay({ type: "schreibzeug:saved", index: 3 });
    expect(hasUnsavedChanges(editor.store.get())).toBe(true);
    relay.relay({ type: "schreibzeug:saved", index: 4 });
    expect(hasUnsavedChanges(editor.store.get())).toBe(false);

    // Nach einem Rückgängig sagt ein Speichern dazu, bis zu welcher Kürzung des Protokolls es reicht.
    relay.relay({ type: "schreibzeug:saved", index: -1, length: 2, cuts: 1 });
    expect(hasUnsavedChanges(editor.store.get())).toBe(true);
    expect((await editor.save()).session).toEqual({ baseVersion: 1, index: 2, key: "key-1", cuts: 1 });
  });

  it("stays unsaved when others save in another session at the same version", async () => {
    const { relay, editor } = await openShared();
    relay.relay({ type: "unSaveLock", index: 0, syncChangesIndex: 2 });
    // Die eigene Sitzung verfiel ungespeichert: Nach dem Abriss nennt das Relay eine andere und schickt die Engine weg.
    relay.relay({ type: "schreibzeug:session", baseVersion: 1, key: "key-2" });
    relay.relay({ type: "error", description: "Restore error. Session ended.", code: 4004 });
    relay.relay({ type: "schreibzeug:saved", index: 5 });
    expect(hasUnsavedChanges(editor.store.get())).toBe(true);
  });

  it("saves once after the relay sent it away, also when the log was cut since", async () => {
    // Der Relay nennt dann -1 (session.ts markSaved); die Kopie weicht ab, noch einmal hilft nicht.
    const { relay, editor } = await openShared();
    relay.relay({ type: "unSaveLock", index: 0, syncChangesIndex: 2 });
    relay.relay({ type: "error", description: "Restore error. Document modified.", code: 4004 });
    expect(hasUnsavedChanges(editor.store.get())).toBe(true);
    const saved = await editor.save();
    expect(saved.session).toEqual({ baseVersion: 1, index: 2, key: "key-1", cuts: 0 });
    editor.markSaved(saved);
    relay.relay({ type: "schreibzeug:saved", index: -1, length: 3, cuts: 1 });
    expect(hasUnsavedChanges(editor.store.get())).toBe(false);
  });

  /*
   * Gespeichert wird auch, was die Engine noch nicht gesendet hat (sie wartet nach dem Tippen eine
   * Sekunde, word/api.js _autoSaveInner). Nimmt sie es vorher zurück, sendet sie nichts mehr: Vom
   * Relay kommt kein Hinweis, dass die Version nicht mehr passt.
   */
  it("stays unsaved when typing went on during a save and the answer to the next one is lost", async () => {
    const { engine, relay, editor } = await openShared();
    const api = engine.api();
    const unsaved = () => hasUnsavedChanges(editor.store.get());
    relay.relay({ type: "unSaveLock", index: 0, syncChangesIndex: 4 });
    const first = await editor.save();
    // Weitergetippt, während die Kopie hochlädt; dann ist die Verbindung weg, gesendet wird nichts mehr.
    Object.assign(api, { unsent: true, modified: true });
    api.emit("asc_onDocumentModifiedChanged");
    api.emit("asc_onStartAction", 0, 20);
    relay.relay({ type: "schreibzeug:saved", index: 4, length: 4, cuts: 0 });
    // Das Zeichen der Engine ist danach weg, obwohl sie noch etwas zu senden hat.
    editor.markSaved(first);
    expect(unsaved()).toBe(true);
    editor.markMaybeSaved(await editor.save());
    expect(unsaved()).toBe(true);
  });

  describe("with a change stored before the engine sent it", () => {
    /** Tippen und Rückgängig, wie die Engine es meldet (word/api.js CheckChangedDocument). */
    const setUnsent = (
      api: ReturnType<Awaited<ReturnType<typeof openShared>>["engine"]["api"]>,
      unsent: boolean,
    ) => {
      api.unsent = unsent;
      api.modified = unsent;
      api.emit("asc_onDocumentModifiedChanged");
    };
    const typedAndCopied = async () => {
      const { engine, relay, editor } = await openShared();
      const api = engine.api();
      setUnsent(api, true);
      const unsaved = () => hasUnsavedChanges(editor.store.get());
      return { api, relay, editor, unsaved, copy: await editor.save() };
    };

    it("has the undo to save, once", async () => {
      const { api, editor, unsaved, copy } = await typedAndCopied();
      editor.markSaved(copy);
      expect(unsaved()).toBe(false);
      setUnsent(api, false);
      expect(unsaved()).toBe(true);
      editor.markSaved(await editor.save());
      expect(unsaved()).toBe(false);
    });

    it("has it to save also when the undo came while the copy was on its way", async () => {
      const { api, editor, unsaved, copy } = await typedAndCopied();
      setUnsent(api, false);
      editor.markSaved(copy);
      expect(unsaved()).toBe(true);
    });

    it("leaves it to the log once the engine has sent the change", async () => {
      const { api, relay, editor, unsaved, copy } = await typedAndCopied();
      editor.markSaved(copy);
      relay.relay({ type: "unSaveLock", index: 0, syncChangesIndex: 4 });
      setUnsent(api, false);
      expect(editor.store.get().document.modified).toBe(false);
      relay.relay({ type: "schreibzeug:saved", index: 4, length: 4, cuts: 0 });
      expect(unsaved()).toBe(false);
    });
  });

  it("lets the engine send before it saves, and names what the relay then has", async () => {
    const { engine, relay, editor } = await openShared();
    const api = engine.api();
    Object.assign(api, { unsent: true, sends: true });
    const saving = editor.save();
    expect(api.calls).toContainEqual(["asc_Save", true]);
    api.unsent = false;
    api.canSave = true;
    relay.relay({ type: "unSaveLock", index: 0, syncChangesIndex: 4 });
    expect(await saving).toMatchObject({ seen: 4, session: { index: 4 } });
    expect(await saving).not.toHaveProperty("unsentAt");
  });

  it("does not count as saved what was typed while the copy was on its way", async () => {
    const { engine, relay, editor } = await openShared();
    const api = engine.api();
    relay.relay({ type: "unSaveLock", index: 0, syncChangesIndex: 4 });
    const copy = await editor.save();
    Object.assign(api, { unsent: true, modified: true });
    api.emit("asc_onDocumentModifiedChanged");
    relay.relay({ type: "schreibzeug:saved", index: 4, length: 4, cuts: 0 });
    editor.markSaved(copy);
    expect(hasUnsavedChanges(editor.store.get())).toBe(true);
    // Gesendet zählt es das Protokoll, und die Engine meldet sich wieder unverändert.
    Object.assign(api, { unsent: false, modified: false });
    relay.relay({ type: "unSaveLock", index: 4, syncChangesIndex: 5 });
    api.emit("asc_onDocumentModifiedChanged");
    relay.relay({ type: "schreibzeug:saved", index: 5, length: 5, cuts: 0 });
    expect(hasUnsavedChanges(editor.store.get())).toBe(false);
  });

  it("does not count as saved what came after a copy with changes the engine could not send", async () => {
    // Solange sie eine Schrift lädt, sendet die Engine nichts (word/api.js _saveCheck); danach trägt sie den Text ein.
    const { engine, editor } = await openShared();
    const api = engine.api();
    const history = { Points: [{}], Index: 0 };
    Object.assign(engine.window.AscCommon.History, history);
    const type = () => {
      Object.assign(api, { unsent: true, modified: true });
      api.emit("asc_onDocumentModifiedChanged");
    };
    type();
    const unsaved = () => hasUnsavedChanges(editor.store.get());
    const copy = await editor.save();
    history.Points.push({});
    Object.assign(engine.window.AscCommon.History, { Index: 1 });
    type();
    editor.markSaved(copy);
    expect(unsaved()).toBe(true);
    editor.markSaved(await editor.save());
    expect(unsaved()).toBe(false);
  });

  it("does not count as saved what a paste added to its step after the copy", async () => {
    // Die Engine beginnt den Schritt vor dem Laden der Schrift und füllt ihn danach (word/api.js asc_PasteData).
    const { engine, editor } = await openShared();
    const step = { Items: [] as unknown[] };
    Object.assign(engine.window.AscCommon.History, { Points: [step], Index: 0 });
    Object.assign(engine.api(), { unsent: true, modified: true });
    const copy = await editor.save();
    step.Items.push({});
    editor.markSaved(copy);
    expect(hasUnsavedChanges(editor.store.get())).toBe(true);
    editor.markSaved(await editor.save());
    expect(hasUnsavedChanges(editor.store.get())).toBe(false);
  });

  it("does not wait for a relay it has lost, nor in a document of one's own", async () => {
    const shared = await openShared();
    shared.engine.api().unsent = true;
    shared.engine.api().emit("asc_onStartAction", 0, 20); // c_oAscAsyncAction.Disconnect
    await shared.editor.save();
    const alone = await openReady();
    alone.engine.api().unsent = true;
    await alone.editor.save();
    for (const { engine } of [shared, alone])
      expect(engine.api().calls.some(([name]) => name === "asc_Save")).toBe(false);
  });

  it("sends nothing from an engine that has failed, but still gives a copy to download", async () => {
    const { engine, editor } = await openShared();
    Object.assign(engine.api(), { unsent: true, sends: true });
    engine.api().emit("asc_onError", -25, 0); // common/errorCodes.js EditingError
    expect((await editor.save()).bytes).toEqual(savedDocx);
    expect(engine.api().calls.some(([name]) => name === "asc_Save")).toBe(false);
  });

  it("does not wait for a session that is over: its last save goes out at once", async () => {
    const { engine, editor } = await openShared();
    Object.assign(engine.api(), { unsent: true, sends: true });
    engine.api().emit("asc_onCoAuthoringDisconnect", true);
    await editor.save();
    expect(engine.api().calls.some(([name]) => name === "asc_Save")).toBe(false);
  });

  it("gives no copy to store if the engine fails while it sends", async () => {
    const { engine, relay, editor } = await openShared();
    Object.assign(engine.api(), { unsent: true, sends: true });
    const saving = editor.save();
    engine.api().emit("asc_onError", -25, 0);
    relay.relay({ type: "unSaveLock", index: 0, syncChangesIndex: 4 });
    await expect(saving).rejects.toThrow("The engine failed.");
  });

  it("claims only the changes its copy holds, not one from someone else still to be applied", async () => {
    const { engine, relay, editor } = await openShared();
    relay.relay({ type: "authChanges", changes: ["a", "b"] });
    relay.relay({ type: "saveChanges", changes: ["c"], syncChangesIndex: 3 });
    expect((await editor.save()).session).toMatchObject({ index: 3 }); // schon übernommen
    // Zwei weitere, und die Engine kommt nicht dazu (cell/api.js _autoSaveInner bei offener Zelle).
    relay.relay({ type: "saveChanges", changes: ["d"], syncChangesIndex: 4 });
    engine.api().others = true;
    relay.relay({ type: "saveChanges", changes: ["e"], syncChangesIndex: 5 });
    expect((await editor.save()).session).toMatchObject({ index: 3 });
  });

  it("saves on, but slower, while the relay does not answer", async () => {
    // Solange die Engine auf das Relay wartet, meldet die Tabelle Neues nicht (cell/api.js
    // onUpdateDocumentModified): Ob nach der Kopie etwas dazukam, weiß dann niemand.
    vi.useFakeTimers();
    try {
      const opening = openShared();
      await vi.advanceTimersByTimeAsync(0);
      const { engine, relay, editor } = await opening;
      Object.assign(engine.api(), { unsent: true, sends: true, modified: true });
      const saving = editor.save();
      await vi.advanceTimersByTimeAsync(SEND_TIMEOUT_MS);
      editor.markSaved(await saving);
      const delay = () => autosaveDelay(editor.store.get().session, editor.store.get().document.modified);
      expect(hasUnsavedChanges(editor.store.get())).toBe(true);
      expect(delay()).toBe(AUTOSAVE_DELAY.fallback);
      relay.relay({ type: "unSaveLock", index: 0, syncChangesIndex: 1 });
      expect(delay()).toBe(AUTOSAVE_DELAY.author);
    } finally {
      vi.useRealTimers();
    }
  });

  it("turns on fast co-editing once the document is shown, as web-apps does", async () => {
    const { engine } = await openShared();
    expect(engine.api().calls).toEqual(
      expect.arrayContaining([
        ["asc_SetFastCollaborative", true],
        ["SetCollaborativeMarksShowType", 2],
        ["asc_setAutoSaveGap", 1],
      ]),
    );
  });

  it("co-edits fast before a viewer's document loads, so a PDF opens with the others' changes", async () => {
    const { engine } = await openShared({ mode: "view" });
    const names = engine.api().calls.map(([name]) => name);
    const order = ["asc_SetFastCollaborative", "asc_setPdfViewer", "asc_setViewMode", "asc_LoadDocument"];
    expect(names.filter((name) => order.includes(name)).slice(0, 4)).toEqual(order);
  });
});

describe("openWordDocument", () => {
  it("converts the .docx into the engine's binary format before opening", async () => {
    const { converter } = await openReady();
    expect(converter.conversions[0]).toEqual({ bytes: docx, from: "docx", to: "bin" });
  });

  it("hands the converted bytes to the engine when it asks for the local document", async () => {
    const { engine } = await openReady();
    const call = engine.api().calls.find(([name]) => name === "asc_openDocumentFromBytes");
    expect(call?.[1]).toBe(binary);
  });

  it("takes a conversion started before the frame loaded, and converts nothing again", async () => {
    const engine = createFakeEngine();
    const converter = fakeConverter();
    const converted = convertForEngine({ bytes: docx, convert: converter.convert }, "word");
    const opening = openWordDocument(engine.window, optionsWith(converter.convert, { converted }));
    await flush();
    engine.api().emit("asc_onDocumentContentReady");
    await opening;
    expect(converter.conversions).toEqual([{ bytes: docx, from: "docx", to: "bin" }]);
    const call = engine.api().calls.find(([name]) => name === "asc_openDocumentFromBytes");
    expect(call?.[1]).toBe(binary);
  });

  it("makes the engine's API while the file is still converted, and gives it the document after", async () => {
    const engine = createFakeEngine();
    let finish: (converted: { bytes: Uint8Array; media: Record<string, Uint8Array> }) => void = () => {};
    const converted = new Promise<{ bytes: Uint8Array; media: Record<string, Uint8Array> }>((resolve) => {
      finish = resolve;
    });
    const opening = openWordDocument(engine.window, optionsWith(fakeConverter().convert, { converted }));
    // The API exists at once, so sdkjs loads sdk-all.js during the conversion (apiBase.js _init).
    expect(engine.api().docInfo).toEqual({});
    finish({ bytes: binary, media: {} });
    await flush();
    expect(engine.api().docInfo).toMatchObject({ Url: "_offline_" });
    engine.api().emit("asc_onDocumentContentReady");
    await opening;
    const call = engine.api().calls.find(([name]) => name === "asc_openDocumentFromBytes");
    expect(call?.[1]).toBe(binary);
  });

  it("opens in offline mode with the document info sdkjs needs", async () => {
    const { engine } = await openReady();
    expect(engine.window.io).toBeUndefined();
    expect(engine.api().docInfo).toMatchObject({
      Url: "_offline_",
      Title: "Angebot.docx",
      Format: "docx",
      Mode: "edit",
    });
  });

  it("switches off the document's macros", async () => {
    const { engine } = await openReady();
    expect(engine.api().docInfo).toMatchObject({ IsEnabledMacroses: false });
  });

  it("opens read-only for someone who may only look", async () => {
    const engine = createFakeEngine();
    const opening = openWordDocument(engine.window, optionsWith(fakeConverter().convert, { mode: "view" }));
    await flush();
    engine.api().emit("asc_onDocumentContentReady");
    await opening;
    expect(engine.api().docInfo).toMatchObject({ Mode: "view", Permissions: { edit: false } });
    const names = engine.api().calls.map(([name]) => name);
    expect(names.indexOf("asc_setViewMode")).toBeGreaterThan(-1);
    expect(names.indexOf("asc_setViewMode")).toBeLessThan(names.indexOf("asc_LoadDocument"));
    // Ein PDF verfolgt die Änderungen anderer nur mit diesem Schalter (pdf/api.js isLiveViewer).
    expect(engine.api().calls).toContainEqual(["asc_setPdfViewer", true]);
    expect(names.indexOf("asc_setPdfViewer")).toBeLessThan(names.indexOf("asc_setViewMode"));
  });

  it("follows the web-apps sequence: doc info, permissions, load", async () => {
    const { engine } = await openReady();
    const names = engine.api().calls.map(([name]) => name);
    const order = ["asc_setDocInfo", "asc_getEditorPermissions", "asc_LoadDocument"].map((n) =>
      names.indexOf(n),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("checks spelling unless it is switched off, and follows the misspelled word at the cursor", async () => {
    const { engine, editor } = await openReady();
    expect(engine.api().calls).toContainEqual(["asc_setSpellCheck", true]);
    expect(editor.store.get().spelling.enabled).toBe(true);

    const word = { get_Word: () => "Angbot", get_Checked: () => false, get_Variants: () => ["Angebot"] };
    engine
      .api()
      .emit("asc_onFocusObject", [
        { asc_getObjectType: () => 0 },
        { asc_getObjectType: () => 5, get_ObjectType: () => 5, get_ObjectValue: () => word },
      ]);
    expect(editor.store.get().spelling.misspelled).toEqual({ word: "Angbot", suggestions: ["Angebot"] });
    editor.spelling.replace("Angebot");
    editor.spelling.ignore(true);
    expect(engine.api().calls.slice(-2)).toEqual([
      ["asc_replaceMisspelledWord", "Angebot", word],
      ["asc_ignoreMisspelledWord", word, true],
    ]);

    engine.api().emit("asc_onFocusObject", [{ asc_getObjectType: () => 0 }]);
    expect(editor.store.get().spelling.misspelled).toBeNull();
    editor.spelling.setEnabled(false);
    expect(editor.store.get().spelling.enabled).toBe(false);
  });

  it("fills the engine's shortcut table once the document is shown, as web-apps does", async () => {
    const { engine } = await openReady();
    expect(engine.api().calls.filter(([name]) => name === "asc_resetAllShortcutTypes")).toHaveLength(1);
  });

  it("leaves spelling unchecked when switched off", async () => {
    const engine = createFakeEngine();
    const converter = fakeConverter();
    const opening = openWordDocument(engine.window, optionsWith(converter.convert, { spellCheck: false }));
    await flush();
    engine.api().emit("asc_onDocumentContentReady");
    await opening;
    expect(engine.api().calls).toContainEqual(["asc_setSpellCheck", false]);
  });

  it("gives the engine's input the keys when someone presses the mouse in the frame", async () => {
    const { engine } = await openReady();
    expect(engine.press()).toBe(1);
  });

  it("hands a right click on to whoever shows the menu", async () => {
    const { engine, editor } = await openReady();
    const requests: unknown[] = [];
    const stop = editor.onContextMenu((request) => requests.push(request));
    engine.api().emit("asc_onContextMenu", { get_Type: () => 0, get_X: () => 12, get_Y: () => 34 });
    stop();
    engine.api().emit("asc_onContextMenu", { get_Type: () => 0, get_X: () => 1, get_Y: () => 1 });
    expect(requests).toEqual([{ x: 12, y: 34, area: "body" }]);
  });

  it("opens our search on Strg+F instead of the browser's", async () => {
    const { engine, editor } = await openReady();
    const shortcuts: string[] = [];
    editor.onShortcut((shortcut) => shortcuts.push(shortcut));
    const event = new KeyboardEvent("keydown", { key: "h", ctrlKey: true, cancelable: true });
    engine.window.dispatchEvent(event);
    expect(shortcuts).toEqual(["replace"]);
    expect(event.defaultPrevented).toBe(true);
  });

  it("makes a PDF from the print commands and the fonts in use", async () => {
    const engine = createFakeEngine();
    Object.assign(engine.window, {
      location: { href: "https://office.example.org/engine/frame/editor/word/main/index.html" },
      fetch: async () => new Response(new Uint8Array(40)),
    });
    const rendered: Array<{ commands: number[]; fonts: string[] }> = [];
    const opening = openWordDocument(
      engine.window,
      optionsWith(fakeConverter().convert, {
        renderPdf: async (_document, commands, fonts) => {
          rendered.push({ commands: [...commands], fonts: fonts.map((font) => font.name) });
          return new Uint8Array([0x25, 0x50, 0x44, 0x46]);
        },
      }),
    );
    await flush();
    engine.api().emit("asc_onDocumentContentReady");
    const editor = await opening;
    expect([...((await editor.exportPdf?.()) ?? [])]).toEqual([0x25, 0x50, 0x44, 0x46]);
    expect(rendered).toEqual([{ commands: [1, 2, 3], fonts: ["000", "002"] }]);
    expect(engine.api().calls).toContainEqual(["ToRendererPart", true, true]);
  });

  it.each([
    ["the second try works", 1, "PDF"],
    ["both tries fail", 2, "attempt 1"],
  ])("draws a PDF once more when x2t stops: %s", async (_case, failures, ends) => {
    const engine = createFakeEngine();
    Object.assign(engine.window, {
      location: { href: "https://office.example.org/engine/frame/editor/word/main/index.html" },
      fetch: async () => new Response(new Uint8Array(40)),
    });
    const attempts: number[][] = [];
    const opening = openWordDocument(
      engine.window,
      optionsWith(fakeConverter().convert, {
        renderPdf: async (_document, commands) => {
          attempts.push([...commands]);
          if (attempts.length <= failures) throw new Error(`attempt ${attempts.length}`);
          return new TextEncoder().encode("PDF");
        },
      }),
    );
    await flush();
    engine.api().emit("asc_onDocumentContentReady");
    const editor = await opening;
    const end = await editor.exportPdf?.().then(
      (bytes) => new TextDecoder().decode(bytes),
      (error: Error) => error.message,
    );
    expect(end).toBe(ends);
    expect(attempts).toEqual([
      [1, 2, 3],
      [1, 2, 3],
    ]);
  });

  it("draws no PDF once more after the document was closed", async () => {
    const engine = createFakeEngine();
    Object.assign(engine.window, {
      location: { href: "https://office.example.org/engine/frame/editor/word/main/index.html" },
      fetch: async () => new Response(new Uint8Array(40)),
    });
    const attempts: number[][] = [];
    const opening = openWordDocument(
      engine.window,
      optionsWith(fakeConverter().convert, {
        // Beim Schließen endet der Konverter, und der Rahmen kommt weg (apps/web use-engine-editor.ts).
        renderPdf: async (_document, commands) => {
          attempts.push([...commands]);
          Object.assign(engine.window, { closed: true });
          throw new Error("The converter was closed.");
        },
      }),
    );
    await flush();
    engine.api().emit("asc_onDocumentContentReady");
    const editor = await opening;
    await expect(editor.exportPdf?.()).rejects.toThrow("The converter was closed.");
    expect(attempts).toHaveLength(1);
  });

  const FONTS = "https://office.example.org/engine/fonts/";

  /** Ein offenes Dokument; `refuse` antwortet statt der Schriften, die es nennt. `given`: die Schriften je Umwandlung. */
  const openWithFonts = async (
    refuse: (name: string) => Response | undefined,
    prepare: (window: ReturnType<typeof createFakeEngine>["window"]) => void = () => {},
  ) => {
    const engine = createFakeEngine();
    prepare(engine.window);
    const bytes = new Map<string, Uint8Array>();
    const given: string[][] = [];
    Object.assign(engine.window, {
      location: { href: "https://office.example.org/engine/frame/editor/word/main/index.html" },
      fetch: async (url: string) =>
        (url.startsWith(FONTS) && refuse(url.slice(FONTS.length))) || new Response(new Uint8Array(40)),
    });
    const opening = openWordDocument(
      engine.window,
      optionsWith(fakeConverter().convert, {
        renderPdf: async (_document, _commands, fonts) => {
          given.push(fonts.map(({ name }) => name));
          for (const font of fonts) bytes.set(font.name, font.bytes);
          return new Uint8Array([37, 80]);
        },
        expectReply: async (asked) => {
          const { ok, status } = await asked;
          if (!ok) throw new Error(`Der Server antwortet nicht wie erwartet (HTTP ${status}).`);
        },
      }),
    );
    await flush();
    engine.api().emit("asc_onDocumentContentReady");
    return { editor: await opening, given, bytes };
  };

  it.each([
    ["an error", () => new Response("down", { status: 503 }), "(HTTP 503)"],
    // Zu einer Datei, die es nicht gibt, schickt unser Server index.html (apps/server src/web.ts).
    ["a page", () => new Response("<!doctype html>"), "a page instead of the font 000"],
  ])(
    "makes no PDF when the server answers with %s for a font it needs, and then asks again",
    async (_case, reply, reason) => {
      const server = { down: true };
      const { editor, given } = await openWithFonts((name) =>
        server.down && name === "000" ? reply() : undefined,
      );
      for (const pdfa of [false, true]) await expect(editor.exportPdf?.(pdfa)).rejects.toThrow(reason);
      expect(given).toEqual([]);
      server.down = false;
      await editor.exportPdf?.();
      expect(given).toEqual([["000", "002"]]);
    },
  );

  it("makes a PDF without a font that does not load if the engine never drew with it", async () => {
    const { editor, given } = await openWithFonts((name) =>
      name === "002" ? new Response("down", { status: 503 }) : undefined,
    );
    await editor.exportPdf?.();
    expect(given).toEqual([["000"]]);
  });

  it("takes the font the engine carries in itself from there, as the server may no longer have it", async () => {
    const builtIn = new Uint8Array([0, 1, 0, 0, 7, 9, 9]);
    const { editor, given, bytes } = await openWithFonts(
      (name) => (name === "000" ? new Response("<!doctype html>") : undefined),
      (window) => {
        Object.assign(window.AscCommon.g_font_loader, {
          fontInfos: [{ indexR: 0, faceIndexR: 0 }],
          map_font_index: { ASCW3: 0 },
        });
        // common/libfont/map.js: Die Bytes liegen im Speicher der Engine, dahinter anderes.
        Object.assign(window.AscFonts, { getFontStream: () => ({ data: builtIn, size: 5 }) });
      },
    );
    await editor.exportPdf?.();
    // In der Reihenfolge der Engine: x2t wählt danach den Ersatz für eine Schrift, die fehlt.
    expect(given).toEqual([["000", "002"]]);
    expect(bytes.get("000")).toEqual(new Uint8Array([0, 1, 0, 0, 7]));
  });

  it("has no PDF without a converter for it", async () => {
    const { editor } = await openReady();
    expect(editor.exportPdf).toBeNull();
  });

  it("hands the document's images to the engine and gives them back on save", async () => {
    const { engine, editor, converter } = await openReady();
    const urls = engine.window.AscCommon.g_oDocumentUrls.getUrls();
    expect(Object.keys(urls)).toEqual(["media/image1.png", "media/missing-picture.png"]);
    await editor.save();
    expect(converter.conversions.at(-1)).toMatchObject({
      from: "bin",
      to: "docx",
      media: { "image1.png": logo },
    });
  });

  it("offers no image insertion without a place to keep images", async () => {
    const { editor } = await openReady();
    expect(editor.insertImage).toBeNull();
  });

  it("stores an inserted image, puts it in by its URL and saves it under its name", async () => {
    const engine = createFakeEngine();
    const converter = fakeConverter();
    const uploads: Uint8Array[] = [];
    const store = (name: string) => `https://schreibzeug.example/api/files/f1/media/${name}`;
    const images = {
      upload: async (bytes: Uint8Array) => {
        uploads.push(bytes);
        return { name: "abc.png", url: store("abc.png") };
      },
    };
    const opening = openWordDocument(engine.window, optionsWith(converter.convert, { images }));
    await flush();
    engine.api().emit("asc_onDocumentContentReady");
    const editor = await opening;
    const photo = new Uint8Array([137, 80, 78, 71, 9]);
    engine.serve(store("abc.png"), photo);

    await editor.insertImage?.(photo);
    expect(uploads).toEqual([photo]);
    expect(engine.api().calls).toContainEqual(["AddImageUrl", [store("abc.png")]]);
    expect(engine.window.AscCommon.g_oDocumentUrls.getUrls()["media/abc.png"]).toBe(store("abc.png"));

    await editor.save();
    expect(converter.conversions.at(-1)?.media).toEqual({
      "image1.png": logo,
      "abc.png": photo,
      // Der Platzhalter für fehlende Bilder ist immer dabei; x2t schreibt nur, was das Dokument nennt.
      "missing-picture.png": expect.any(Uint8Array),
    });
  });

  it("frees a document's pictures once the next one ends, also when that never got to be shown", async () => {
    const freed: string[] = [];
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void freed.push(url));
    const pictureOf = ({ window }: ReturnType<typeof createFakeEngine>) =>
      window.AscCommon.g_oDocumentUrls.getUrls()["media/image1.png"] as string;
    const first = await openReady();
    first.editor.close();
    freed.length = 0;

    // Wer geht, solange das Dokument noch lädt, nimmt den Rahmen weg, ohne es zu schließen.
    const aborted = createFakeEngine();
    void openWordDocument(aborted.window, optionsWith(fakeConverter().convert));
    await flush();
    aborted.window.dispatchEvent(new Event("pagehide"));
    expect(freed).toEqual([pictureOf(first.engine)]);

    const last = await openReady();
    last.editor.close();
    last.engine.window.dispatchEvent(new Event("pagehide"));
    expect(freed).toEqual([pictureOf(first.engine), pictureOf(aborted)]);
  });

  const MEDIA = "https://office.example.org/api/files/1/";

  /** An open document whose images the server (or the browser, which holds those of the file) refuses from now on, and a converter that cannot do without them. */
  const openRefused = async (
    needsImages: boolean,
    image = async () => new Response("{}", { status: 404 }),
    inBrowser = false,
  ) => {
    const engine = createFakeEngine();
    const converter = fakeConverter();
    const given: unknown[] = [];
    const answer = <T>(media: MediaFiles | undefined, result: T): T => {
      given.push(media);
      if (needsImages) throw new Error("x2t aborted");
      return result;
    };
    const options = optionsWith(
      async (bytes, from, to, media) =>
        to === "bin" ? converter.convert(bytes, from, to, media) : answer(media, { bytes, media: {} }),
      {
        renderPdf: async (_document, _commands, _fonts, media) => answer(media, new Uint8Array([37, 80])),
        expectReply: async (asked) => {
          const reply = await asked;
          if (!reply.ok) throw new Error("Dieses Bild gibt es nicht.");
        },
      },
    );
    Object.assign(engine.window, { location: { href: "https://office.example.org/engine/index.html" } });
    const opening = openWordDocument(engine.window, options);
    await flush();
    engine.api().emit("asc_onDocumentContentReady");
    const editor = await opening;
    const urls = engine.window.AscCommon.g_oDocumentUrls;
    for (const [path, url] of Object.entries(urls.getUrls()))
      if (url.startsWith("blob:") && !inBrowser) urls.addUrls({ [path]: `${MEDIA}${path}` });
    Object.assign(engine.window, {
      fetch: async (url: string) =>
        url.startsWith(inBrowser ? "blob:" : MEDIA) ? image() : new Response(new Uint8Array(40)),
    });
    return { engine, editor, given };
  };
  const ways = [
    ["save", (editor: WordEditor) => editor.save()],
    ["PDF", (editor: WordEditor) => editor.exportPdf?.()],
    ["PDF/A", (editor: WordEditor) => editor.exportPdf?.(true)],
  ] as const;

  it.each(ways)("says for a %s in the words of the app why an image did not load", async (_way, run) => {
    const { editor, given } = await openRefused(true);
    await expect(run(editor)).rejects.toThrow("Dieses Bild gibt es nicht.");
    // Empty, not the answer's text, and not left out: x2t would drop a missing image without a word.
    expect(given).toEqual([{ "image1.png": new Uint8Array(0), "missing-picture.png": new Uint8Array(0) }]);
  });

  it.each(ways)(
    "does a %s although an image the document no longer needs did not load",
    async (_way, run) => {
      const { editor } = await openRefused(false);
      await expect(run(editor)).resolves.toBeDefined();
    },
  );

  const noAnswer = async () => {
    throw new TypeError("Failed to fetch");
  };

  it.each(ways)("says for a %s that the server did not answer for an image", async (_way, run) => {
    const { editor } = await openRefused(true, noAnswer);
    await expect(run(editor)).rejects.toThrow("Failed to fetch");
  });

  it("does not blame the server for an image that is gone from the browser", async () => {
    const { editor } = await openRefused(true, noAnswer, true);
    await expect(editor.save()).rejects.toThrow("The image is no longer in the browser.");
  });

  it("says for a mail merge in the words of the app why an image did not load", async () => {
    const { engine, editor } = await openRefused(true);
    engine.api().asc_GetReceptionsCount = () => 1;
    Object.assign(engine.api().WordControl.m_oLogicDocument, { Get_MailMergedDocument: () => ({}) });
    Object.assign(engine.window, {
      AscCommonWord: {
        BinaryFileWriter: class {
          Write = () => "DOCY";
        },
      },
    });
    await expect(editor.mailMerge.mergedDocx()).rejects.toThrow("Dieses Bild gibt es nicht.");
  });

  it("is ready once the content is shown", async () => {
    const { editor } = await openReady();
    expect(editor.store.get().status).toBe("ready");
  });

  it("knows the page and the line spacing at the cursor, and changes them", async () => {
    const { engine, editor } = await openReady();
    const section = {
      get_W: () => 297,
      get_H: () => 210,
      get_Orientation: () => 1,
      get_TopMargin: () => 12.7,
      get_LeftMargin: () => 12.7,
      get_BottomMargin: () => 12.7,
      get_RightMargin: () => 12.7,
      put_TopMargin: () => {},
      put_LeftMargin: () => {},
      put_BottomMargin: () => {},
      put_RightMargin: () => {},
    };
    engine.api().emit("asc_onSectionProps", section);
    engine.api().emit("asc_onParaSpacingLine", { asc_getLine: () => 1.5, asc_getLineRule: () => 1 });
    expect(editor.store.get().page).toEqual({
      width: 297,
      height: 210,
      portrait: false,
      margins: { top: 12.7, left: 12.7, bottom: 12.7, right: 12.7 },
    });
    expect(editor.store.get().paragraph.lineSpacing).toBe(1.5);

    editor.layout.setOrientation(true);
    editor.layout.setLineSpacing(1.15);
    expect(engine.api().calls).toContainEqual(["change_PageOrient", true]);
    expect(engine.api().calls).toContainEqual(["put_PrLineSpacing", 1, 1.15]);
  });

  it("feeds engine events into the store", async () => {
    const { engine, editor } = await openReady();
    engine.api().emit("asc_onBold", true);
    engine.api().emit("asc_onFontSize", 14);
    engine.api().emit("asc_onCanUndo", true);
    expect(editor.store.get().text).toMatchObject({ bold: true, fontSize: 14 });
    expect(editor.store.get().document.canUndo).toBe(true);
  });

  it("forgets the font size when several are selected", async () => {
    const { engine, editor } = await openReady();
    engine.api().emit("asc_onFontSize", 14);
    engine.api().emit("asc_onFontSize", undefined);
    expect(editor.store.get().text.fontSize).toBeNull();
  });

  it("notifies subscribers when the state changes", async () => {
    const { engine, editor } = await openReady();
    let calls = 0;
    const unsubscribe = editor.store.subscribe(() => {
      calls += 1;
    });
    engine.api().emit("asc_onItalic", true);
    unsubscribe();
    engine.api().emit("asc_onItalic", false);
    expect(calls).toBe(1);
  });

  it("saves by converting the engine's binary back to .docx", async () => {
    const { engine, converter, editor } = await openReady();
    const saved = await editor.save();
    expect(saved).toEqual({ bytes: savedDocx, seen: 0 });
    const conversion = converter.conversions.at(-1);
    expect(conversion).toMatchObject({ from: "bin", to: "docx" });
    expect(new TextDecoder().decode(conversion?.bytes)).toBe(engine.api().nativeFile);
  });

  it("reads and saves an OpenDocument text as .odt, so it keeps its format", async () => {
    const engine = createFakeEngine();
    const converter = fakeConverter();
    const opening = openWordDocument(engine.window, optionsWith(converter.convert, { openDocument: true }));
    await flush();
    engine.api().emit("asc_onDocumentContentReady");
    const editor = await opening;
    expect(converter.conversions[0]).toMatchObject({ from: "odt", to: "bin" });
    await editor.save();
    expect(converter.conversions.at(-1)).toMatchObject({ from: "bin", to: "odt" });
  });

  it("reads the modified flag from the engine, since the event carries none", async () => {
    const { engine, editor } = await openReady();
    engine.api().modified = true;
    engine.api().emit("asc_onDocumentModifiedChanged");
    expect(editor.store.get().document.modified).toBe(true);

    editor.markSaved({ bytes: savedDocx, seen: 0 });
    expect(engine.api().calls).toContainEqual(["SetUnchangedDocument"]);
    expect(editor.store.get().document.modified).toBe(false);
  });

  it("sagt, wer sonst im Dokument ist, in der Farbe des Cursors", async () => {
    const { engine, editor } = await openReady();
    const user = (idOriginal: string, name: string, view: boolean) => ({
      asc_getIdOriginal: () => idOriginal,
      asc_getUserName: () => name,
      asc_getView: () => view,
    });
    // „u1“ ist das eigene Konto (optionsWith).
    const self = user("u1", "Tristan", false);
    engine.api().emit("asc_onAuthParticipantsChanged", { u11: self, ben2: user("ben", "Ben Krämer", true) });
    expect(editor.store.get().participants).toEqual([
      { id: "ben", name: "Ben Krämer", color: "#00303f", viewer: true },
    ]);
    engine.api().emit("asc_onParticipantsChanged", { u11: self });
    expect(editor.store.get().participants).toEqual([]);
  });

  it("reads the list at the cursor when the selection moves", async () => {
    const { engine, editor } = await openReady();
    engine.api().numbering = 5;
    engine.api().emit("asc_onFocusObject", [selected(0)]);
    expect(editor.store.get().paragraph.list).toBe("bullet");

    engine.api().numbering = 13;
    engine.api().emit("asc_onFocusObject", [selected(0)]);
    expect(editor.store.get().paragraph.list).toBe("number");

    engine.api().numbering = null;
    engine.api().emit("asc_onFocusObject", [selected(0)]);
    expect(editor.store.get().paragraph.list).toBeNull();
  });

  it("shows a list started from the toolbar once the engine has applied it", async () => {
    const { editor } = await openReady();
    await editor.commands.toggleList("number");
    expect(editor.store.get().paragraph.list).toBe("number");
    await editor.commands.toggleList("number");
    expect(editor.store.get().paragraph.list).toBeNull();
  });

  it("knows when the cursor is in a table", async () => {
    const { engine, editor } = await openReady();
    engine.api().emit("asc_onFocusObject", [selected(0), selected(1)]);
    expect(editor.store.get().paragraph.inTable).toBe(true);
    engine.api().emit("asc_onFocusObject", [selected(0)]);
    expect(editor.store.get().paragraph.inTable).toBe(false);
  });

  it("knows when the cursor is in a header or footer, and goes there", async () => {
    const { engine, editor } = await openReady();
    engine.api().emit("asc_onFocusObject", [selected(2), selected(0)]);
    expect(editor.store.get().paragraph.inHeaderFooter).toBe(true);
    engine.api().emit("asc_onFocusObject", [selected(0)]);
    expect(editor.store.get().paragraph.inHeaderFooter).toBe(false);
    const focused = engine.focused();
    editor.headerFooter.edit("footer");
    expect(engine.api().calls).toContainEqual(["GoToFooter", 0]);
    // The keys go back to the engine, so typing lands in the footer.
    expect(engine.focused()).toBe(focused + 1);
  });

  it("knows the link at the cursor and passes on Strg+K and Strg+click", async () => {
    const { engine, editor } = await openReady();
    const link = {
      asc_getObjectType: () => 4,
      get_ObjectType: () => 4,
      get_ObjectValue: () => ({ get_Value: () => "https://schreibzeug.dev", get_Text: () => "Schreibzeug" }),
    };
    engine.api().emit("asc_onFocusObject", [selected(0), link]);
    expect(editor.store.get().paragraph.link).toEqual({
      url: "https://schreibzeug.dev",
      text: "Schreibzeug",
    });
    engine.api().emit("asc_onFocusObject", [selected(0)]);
    expect(editor.store.get().paragraph.link).toBeNull();

    const requests: string[] = [];
    editor.onLinkRequest(() => requests.push("dialog"));
    editor.onLinkOpen((url) => requests.push(url));
    engine.api().emit("asc_onDialogAddHyperlink");
    engine.api().emit("asc_onHyperlinkClick", "https://schreibzeug.dev");
    expect(requests).toEqual(["dialog", "https://schreibzeug.dev"]);
  });

  it("knows the highlight at the cursor and whether formatting is being copied", async () => {
    const { engine, editor } = await openReady();
    engine.api().emit("asc_onTextHighLight", {});
    editor.marking.togglePaintFormat(true);
    expect(editor.store.get().marks).toEqual({ highlight: "#ffff00", painting: true });
    engine.api().emit("asc_onPaintFormatChanged", 0);
    expect(editor.store.get().marks.painting).toBe(false);
  });

  it("tracks changes for the document and shows the change at the cursor", async () => {
    const { engine, editor } = await openReady();
    editor.review.setTracking(true);
    expect(engine.api().calls.filter(([name]) => name.includes("TrackRevisions"))).toEqual([
      ["asc_SetLocalTrackRevisions", null],
      ["asc_SetGlobalTrackRevisions", true],
    ]);
    engine.api().emit("asc_onOnTrackRevisionsChange", null, true);
    expect(editor.store.get().review.tracking).toBe(true);

    const change = {
      get_UserName: () => "Anna Berger",
      get_DateTime: () => 1_790_000_000_000,
      get_Type: () => 1,
      get_Value: () => "neu",
      get_X: () => 40,
      get_Y: () => 120,
    };
    engine.api().emit("asc_onShowRevisionsChange", [change], true);
    expect(editor.store.get().review.atCursor).toEqual([
      { author: "Anna Berger", time: 1_790_000_000_000, kind: "insert", text: "neu", x: 40, y: 120 },
    ]);
    engine.api().emit("asc_onShowRevisionsChange", [change], false);
    expect(editor.store.get().review.atCursor).toEqual([]);

    editor.review.setDisplay("final");
    expect(editor.store.get().review.display).toBe("final");
    expect(engine.api().calls.at(-1)).toEqual(["asc_SetDisplayModeInReview", 1]);
  });

  it("adds, answers, resolves and removes comments through the engine", async () => {
    const { engine, editor } = await openReady();
    const id = editor.comments.add("  Bitte prüfen ");
    expect(id).toBe("comment-1");
    // Typing on would replace the commented text, which the engine leaves selected.
    expect(engine.api().calls.at(-1)).toEqual(["MoveCursorRight", false, false]);
    expect(editor.store.get().comments).toMatchObject([
      { id, text: "Bitte prüfen", author: "Tristan", replies: [] },
    ]);

    editor.comments.reply("comment-1", "Mache ich");
    editor.comments.setResolved("comment-1", true);
    expect(editor.store.get().comments[0]).toMatchObject({
      resolved: true,
      replies: [{ text: "Mache ich", author: "Tristan" }],
    });

    engine.api().emit("asc_onShowComment", ["comment-1"]);
    expect(editor.store.get().activeComments).toEqual(["comment-1"]);

    editor.comments.remove("comment-1");
    expect(editor.store.get().comments).toEqual([]);
    expect(editor.store.get().activeComments).toEqual([]);
  });

  it("marks commented text once the document is shown", async () => {
    const { engine } = await openReady();
    expect(engine.api().calls).toContainEqual(["asc_showComments", false]);
  });

  it("fails when the file cannot be converted", async () => {
    const engine = createFakeEngine();
    const convert: Convert = async () => {
      throw new Error("x2t could not convert docx to bin (code 89)");
    };
    await expect(openWordDocument(engine.window, optionsWith(convert))).rejects.toThrow("code 89");
  });

  it("fails on a critical engine error", async () => {
    const engine = createFakeEngine();
    const opening = openWordDocument(engine.window, optionsWith(fakeConverter().convert));
    await flush();
    engine.api().emit("asc_onError", -82, -1);
    await expect(opening).rejects.toThrow("error -82");
  });

  it("ignores non-critical engine errors", async () => {
    const engine = createFakeEngine();
    const opening = openWordDocument(engine.window, optionsWith(fakeConverter().convert));
    await flush();
    engine.api().emit("asc_onError", 3, 0);
    engine.api().emit("asc_onDocumentContentReady");
    await expect(opening).resolves.toBeDefined();
  });

  it("stays failed after an error the engine did not catch, and still gives a copy", async () => {
    const { editor, engine } = await openReady();
    engine.api().emit("asc_onError", 3, 0);
    expect(editor.store.get().document.failed).toBe(false);
    engine.api().emit("asc_onError", -25, 0);
    engine.api().emit("asc_onEndAction", 0, 20);
    expect(editor.store.get()).toMatchObject({ status: "ready", document: { failed: true } });
    expect((await editor.save()).bytes.length).toBeGreaterThan(0);
  });

  it("gives up when the document does not open in time", async () => {
    const engine = createFakeEngine();
    await expect(
      openWordDocument(engine.window, optionsWith(fakeConverter().convert, { timeoutMs: 10 })),
    ).rejects.toThrow("in time");
  });
});
