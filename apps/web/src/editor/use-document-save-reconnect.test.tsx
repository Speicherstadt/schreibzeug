import { type CoreState, initialCoreState, type OpenedDocument } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type DocumentSave, useDocumentSave } from "./use-document-save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const store = vi.fn();
const editor = {
  save: async () => ({ bytes: new Uint8Array(), seen: 0 }),
  markSaved: () => {},
} as unknown as OpenedDocument<CoreState>;
let saving: DocumentSave;

const Probe = ({ connected }: { connected: boolean }) => {
  const document = { ...initialCoreState.document, connected };
  saving = useDocumentSave(editor, { ...initialCoreState, status: "ready", document }, store);
  return null;
};

describe("useDocumentSave nach einer Unterbrechung", () => {
  let root: Root;
  const show = (connected: boolean) => act(async () => root.render(<Probe connected={connected} />));

  beforeEach(() => {
    root = createRoot(document.createElement("div"));
  });
  afterEach(() => act(async () => root.unmount()));

  it("vergisst einen Fehler von vorher, sobald die Verbindung wieder steht", async () => {
    store.mockRejectedValue(new Error("Die gemeinsame Sitzung ist vorbei."));
    await show(false);
    // Strg+S zwischen dem Neustart und dem Wiederverbinden: Der Server lehnt ab (collab/restart.ts `isOld`).
    await act(async () => {
      await saving.save();
    });
    expect(saving.failure).toBe("Nicht gespeichert: Die gemeinsame Sitzung ist vorbei.");
    await show(true);
    expect(saving.failure).toBeNull();
  });

  it("behält einen Fehler, solange die Verbindung steht", async () => {
    store.mockRejectedValue(new Error("voll"));
    await show(true);
    await act(async () => {
      await saving.save();
    });
    await show(true);
    expect(saving.failure).toBe("Nicht gespeichert: voll");
  });
});
