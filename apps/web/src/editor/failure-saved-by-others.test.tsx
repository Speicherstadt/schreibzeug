import { type CoreState, initialCoreState, type OpenedDocument } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useDocumentSave } from "./use-document-save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** Was der Server ablehnt, wie es der API-Client wirft (api/client.ts). */
const refusal = (message: string) =>
  Object.assign(new Error(message), { status: 409, error: { kind: "conflict", message } });

type ProbeProps = {
  editor: OpenedDocument<CoreState>;
  state: CoreState;
  upload: Parameters<typeof useDocumentSave<CoreState>>[2];
  seen: { saving: ReturnType<typeof useDocumentSave> };
};

const Probe = ({ editor, state, upload, seen }: ProbeProps) => {
  seen.saving = useDocumentSave(editor, state, upload);
  return null;
};

/**
 * Zu zweit: Annas Änderungen (2) sind im Protokoll, ihr Speichern scheitert. Dann speichert Ben das ganze
 * Protokoll, das Relay meldet `schreibzeug:saved` mit 2: Von Anna ist nichts mehr offen.
 */
it.each([
  ["weggeschickt (`drop`, der Kanal bleibt offen)", true],
  ["verbunden", false],
])("nennt keinen Speicherfehler mehr, sobald andere alles gespeichert haben: %s", async (_name, ended) => {
  vi.useFakeTimers();
  const document = { ...initialCoreState.document, connected: true, ended };
  const at = (saved: number): CoreState => ({
    ...initialCoreState,
    status: "ready",
    document,
    session: {
      ...initialCoreState.session,
      seen: 2,
      saved,
      lastAuthor: "me",
      ...(ended ? { sentAway: true } : {}),
    },
  });
  let state = at(0);
  const editor = {
    store: { get: () => state },
    save: async () => ({ bytes: new Uint8Array(), seen: 2 }),
    markSaved: () => {},
    markMaybeSaved: () => {},
  } as unknown as OpenedDocument<CoreState>;
  const upload = vi.fn().mockRejectedValue(refusal("voll"));
  const seen = { saving: {} as ReturnType<typeof useDocumentSave> };
  const show = () => root.render(<Probe editor={editor} state={state} upload={upload} seen={seen} />);
  const root = createRoot(globalThis.document.createElement("div"));
  await act(async () => show());
  await act(async () => vi.advanceTimersByTimeAsync(3_001));
  expect(seen.saving.failure).toContain("voll");
  state = at(2);
  await act(async () => show());
  await act(async () => vi.advanceTimersByTimeAsync(60_000));
  expect(seen.saving.failure).toBeNull();
  await act(async () => root.unmount());
  vi.useRealTimers();
});
