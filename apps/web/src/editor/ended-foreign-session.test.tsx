import {
  type CoreState,
  hasUnsavedChanges,
  initialCoreState,
  joinSession,
  type OpenedDocument,
} from "@schreibzeug/editor-core";
import { act, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { reduceCore } from "../../../../packages/editor-core/src/core-state";
import { createStore } from "../../../../packages/editor-core/src/store";
import { createHub } from "../../../server/src/collab/hub";
import { useDocumentSave } from "./use-document-save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Was der Server ablehnt, wie es der API-Client wirft (api/client.ts). */
const refusal = (message: string) =>
  Object.assign(new Error(message), { status: 409, error: { kind: "conflict", message } });

const change = (changes: string[]) => ({
  type: "saveChanges",
  changes: JSON.stringify(changes),
  startSaveChanges: true,
  endSaveChanges: true,
});
const auth = (user: string) => ({ type: "auth", user: { id: user }, openCmd: { url: `blob:${user}` } });

let saving = {} as ReturnType<typeof useDocumentSave>;
type ProbeProps = {
  store: OpenedDocument<CoreState>["store"];
  editor: OpenedDocument<CoreState>;
  upload: () => Promise<unknown>;
};
const Probe = ({ store, editor, upload }: ProbeProps) => {
  saving = useDocumentSave(editor, useSyncExternalStore(store.subscribe, store.get), upload);
  return null;
};

/**
 * Anna tippt, ihre Verbindung reißt ab, die Datei wird von außen ersetzt, Ben öffnet sie: eine neue
 * Sitzung. Anna kommt zurück, ihr Rest wird mit 409 abgelehnt und steht nur noch in ihrem Tab.
 */
it("nennt weiter, dass der Rest nicht gespeichert ist, wenn andere in der neuen Sitzung speichern", async () => {
  const file = { version: 1 };
  const hub = createHub({ access: async () => ({ version: file.version, role: "edit" }) });

  const links: Array<{ drop: () => void; id: Promise<string | null> }> = [];
  const due: Array<() => void> = [];
  const channel = await joinSession("ws://x", {
    setTimer: (run) => due.push(run),
    createSocket: () => {
      const socket = {
        send: (json: string) => void id.then((open) => open && hub.message(open, JSON.parse(json))),
        // Wie ein echter WebSocket: Nach `close` kommt keine Nachricht mehr an.
        close: () => {
          socket.onmessage = null;
          void id.then((open) => open && hub.close(open));
        },
        onopen: null,
        onmessage: null as ((event: { data: unknown }) => void) | null,
        onclose: null as ((event?: { code: number }) => void) | null,
      };
      const id = Promise.resolve().then(() =>
        hub.open("f", { id: "anna", name: "Anna" }, (message) =>
          socket.onmessage?.({ data: JSON.stringify(message) }),
        ),
      );
      links.push({
        id,
        drop: () =>
          void id.then((open) => {
            if (open) hub.close(open);
            socket.onclose?.({ code: 1006 });
          }),
      });
      return socket;
    },
  });

  // Der Editor: Der Zustand folgt den Nachrichten des Relays wie in document.ts.
  const store = createStore<CoreState>({ ...initialCoreState, status: "ready" });
  channel.observe((json) => store.set((state) => reduceCore(state, { type: "message", json })));
  channel.listen({
    open: () => store.set((state) => reduceCore(state, { type: "connected", value: true })),
    message: () => {},
    lost: () => store.set((state) => reduceCore(state, { type: "connected", value: false })),
    // sdkjs: `reconnect_failed` beendet die Aktion „Disconnect“ und geht in den Ansichtsmodus.
    restarted: () =>
      store.set((state) =>
        reduceCore(reduceCore(state, { type: "connected", value: true }), { type: "ended" }),
      ),
  });
  const editor = {
    store,
    save: async () => ({ bytes: new Uint8Array(), seen: store.get().session.seen }),
    markSaved: () => {},
    markMaybeSaved: () => {},
  } as unknown as OpenedDocument<CoreState>;
  const upload = vi.fn().mockRejectedValue(refusal("Die gemeinsame Sitzung ist vorbei."));
  const root = createRoot(document.createElement("div"));
  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  await act(async () => root.render(<Probe store={store} editor={editor} upload={upload} />));

  channel.send(JSON.stringify(auth("anna")));
  channel.send(JSON.stringify(change(["a1", "a2"])));
  await settle();
  // Das Relay hat Annas Änderungen, noch keine Version.
  expect(store.get().session).toMatchObject({ seen: 2, saved: 0 });

  links[0]?.drop();
  await settle();
  file.version = 2;
  const ben = (await hub.open("f", { id: "ben", name: "Ben" }, () => {})) as string;
  hub.message(ben, auth("ben"));
  const { key } = hub.session("f") as { key: string };

  for (const run of due.splice(0)) run();
  await settle();
  expect(store.get().document.ended).toBe(true);
  expect(upload).toHaveBeenCalledTimes(1);
  const reason = "Die gemeinsame Sitzung ist vorbei.";
  expect(saving.failure ?? "").toContain(reason);

  // Ben arbeitet weiter und speichert: Das sagt über Annas Text nichts.
  await act(async () => {
    hub.message(ben, change(["b1", "b2", "b3"]));
    const save = { baseVersion: 2, index: 3, key };
    hub.begin("f", save);
    hub.stored("f", 3, save);
  });
  expect(saving.failure ?? "").toContain(reason);
  // Auch die Warnung beim Verlassen (save-status.tsx) hängt daran: Ihr Text steht nur in diesem Tab.
  expect(hasUnsavedChanges(store.get())).toBe(true);
  await act(async () => root.unmount());
});
