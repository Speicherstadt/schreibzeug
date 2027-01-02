import { type CoreState, initialCoreState } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EmbedProvider } from "../embed/bridge";
import { createEmbed } from "../embed/embed";
import {
  type DocumentStatus,
  documentStatusOf,
  SaveNotice,
  SaveStatus,
  type SaveStatusProps,
} from "./save-status";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SaveStatus, wenn die Engine endgültig getrennt ist", () => {
  const host = document.createElement("div");
  let root: Root;
  beforeEach(() => {
    root = createRoot(host);
  });
  afterEach(() => act(async () => root.unmount()));

  const show = (
    state: CoreState,
    saveFailure: string | null = null,
    { saving = false, readOnly = false, finished = false, noAccess = false } = {},
  ) =>
    act(async () =>
      root.render(
        <EmbedProvider embed={createEmbed(undefined)}>
          <SaveStatus
            document={documentStatusOf(state, { finished, restarting: false })}
            failure={null}
            saving={saving}
            saveFailure={saveFailure}
            readOnly={readOnly}
            noAccess={noAccess}
          />
        </EmbedProvider>,
      ),
    );
  const ready: CoreState = { ...initialCoreState, status: "ready" };
  const ended: CoreState = { ...ready, document: { ...ready.document, ended: true } };

  it("sagt, dass die Seite neu geladen werden muss, statt „Gespeichert“", async () => {
    await show(ready);
    expect(host.textContent).toBe("Gespeichert");
    await show(ended);
    expect(host.textContent).toBe("Seite neu laden");
    // Auch am Handy als Text, sonst bliebe dort nur ein Symbol.
    expect(host.querySelector(".sr-only")).toBeNull();
  });

  it("sagt, dass der Editor ausgefallen ist, auch wenn die Engine sich dabei trennt", async () => {
    // Bei einem Ausfall meldet sich die Engine selbst ab (common/apiBase.js sendUnhandledError).
    await show({ ...ended, document: { ...ended.document, failed: true } });
    expect(host.textContent).not.toContain("Bearbeiten beendet");
    const failed = host.textContent;
    await show({ ...ready, document: { ...ready.document, failed: true } });
    expect(host.textContent).toBe(failed);
  });

  it("rät erst zum Neuladen, wenn nichts mehr zu speichern ist", async () => {
    await show({ ...ended, document: { ...ended.document, modified: true } });
    expect(host.textContent).toBe("Noch nicht gespeichert");
    // Der Rest ist in einer Version; die Engine meldet ihn trotzdem weiter als ungesendet.
    await show({ ...ended, document: { ...ended.document, modified: true } }, null, { finished: true });
    expect(host.textContent).toBe("Seite neu laden");
    expect(host.querySelector("[data-modified]")?.getAttribute("data-modified")).toBe("false");
  });

  it("bleibt dabei, wenn danach auch der Socket zugeht, und sagt es auch beim Ansehen", async () => {
    // Nach `drop` schließt das Relay den Socket (hub.ts eject), und die Engine beginnt „Disconnect“ erneut.
    await show({ ...ended, document: { ...ended.document, connected: false } });
    expect(host.textContent).toBe("Seite neu laden");
    await show(ended, null, { readOnly: true });
    expect(host.textContent).toBe("Seite neu laden");
  });

  it("verspricht keine neue Verbindung, wenn danach der letzte Versuch zu speichern scheitert", async () => {
    // Nach dem Abmelden oder Entziehen: `drop`, dann schließt das Relay den Socket für immer (hub.ts eject).
    const closed = { ...ended, document: { ...ended.document, connected: false, modified: true } };
    await show(closed, "Nicht gespeichert: Bitte melde dich an.");
    expect(host.textContent).toBe("Nicht gespeichert");
    await show(closed);
    expect(host.textContent).toBe("Noch nicht gespeichert");
  });

  it("wartet, bis ein laufendes Speichern fertig ist", async () => {
    await show(ended, null, { saving: true });
    expect(host.textContent).toBe("Speichert …");
  });

  it("nennt ohne Zugriff nur noch diesen, auch am Handy als Text", async () => {
    await show(ended, "Nicht gespeichert: existiert nicht", { noAccess: true });
    expect(host.textContent).toBe("Kein Zugriff");
    expect(host.querySelector(".sr-only")).toBeNull();
  });

  it("nennt zuerst, dass etwas nicht gespeichert ist", async () => {
    await show(ended, "Nicht gespeichert: voll");
    expect(host.textContent).toBe("Nicht gespeichert");
    await show(ended, "Nicht gespeichert: voll", { saving: true });
    expect(host.textContent).toBe("Speichert …");
  });
});

describe("documentStatusOf", () => {
  const ben = { id: "ben", name: "Ben Krämer", color: "#00303f", viewer: false };
  const shownFor = (document: Partial<CoreState["document"]>) =>
    documentStatusOf(
      { ...initialCoreState, participants: [ben], document: { ...initialCoreState.document, ...document } },
      { finished: false, restarting: false },
    ).participants;

  it("gilt als geändert, solange etwas in keiner Version steht, auch wenn das Relay es hat oder es noch getippt wird", () => {
    const isModified = (state: Partial<CoreState>) =>
      documentStatusOf({ ...initialCoreState, ...state }, { finished: false, restarting: false }).modified;
    const { document, session } = initialCoreState;
    expect(isModified({})).toBe(false);
    expect(isModified({ session: { ...session, seen: 2, saved: 1 } })).toBe(true);
    for (const open of ["typing", "held", "pasting"])
      expect(isModified({ document: { ...document, [open]: true } })).toBe(true);
  });

  it("nennt die anderen nur, solange die Engine erfährt, wer noch da ist", () => {
    expect(shownFor({})).toEqual([ben]);
    expect(shownFor({ connected: false })).toEqual([]);
    expect(shownFor({ ended: true })).toEqual([]);
    expect(shownFor({ failed: true })).toEqual([]);
  });
});

describe("SaveStatus sagt immer das Dringendste, am Handy nur mit dem Symbol", () => {
  const host = document.createElement("div");
  let root: Root;
  beforeEach(() => {
    root = createRoot(host);
  });
  afterEach(() => act(async () => root.unmount()));

  const ready: DocumentStatus = {
    status: "ready",
    modified: false,
    connected: true,
    failed: false,
    pasting: false,
  };
  const show = (given: Partial<DocumentStatus>, props: Partial<SaveStatusProps> = {}) =>
    act(async () =>
      root.render(
        <EmbedProvider embed={createEmbed(undefined, window)}>
          <SaveStatus
            document={{ ...ready, ...given }}
            failure={null}
            saving={false}
            saveFailure={null}
            readOnly={false}
            {...props}
          />
        </EmbedProvider>,
      ),
    );
  const said = () => [host.textContent, host.querySelector("svg")?.getAttribute("class")];

  it("nennt einen Speicherfehler, solange die Verbindung steht, sonst die Trennung", async () => {
    const saveFailure = "Nicht gespeichert: voll";
    await show({ modified: true }, { saveFailure });
    expect(said()).toEqual(["Nicht gespeichert", expect.stringContaining("lucide-triangle-alert")]);
    // Getrennt versucht es der Editor nicht von selbst wieder; den Fehler nennt die Zeile darunter.
    await show({ modified: true, connected: false }, { saveFailure });
    expect(said()).toEqual(["Verbindet neu …", expect.stringContaining("lucide-wifi-off")]);
  });

  it("nennt nach der Ankündigung den Neustart, aber erst, wenn die Verbindung weg ist", async () => {
    await show({ connected: false, restarting: true });
    expect(said()).toEqual(["Server startet neu …", expect.stringContaining("lucide-wifi-off")]);
    // Bis dahin speichert der Editor noch, und das zählt.
    await show({ restarting: true }, { saving: true });
    expect(host.textContent).toBe("Speichert …");
    await show({ restarting: true });
    expect(host.textContent).toBe("Gespeichert");
    // Kommt der Server nicht zurück, hilft nur neu laden.
    await show({ connected: false, restarting: true, ended: true });
    expect(host.textContent).toBe("Seite neu laden");
  });

  it("sagt, dass die Datei nicht aufging", async () => {
    await show({ status: "loading" }, { failure: "Die Datei ist beschädigt." });
    expect(said()).toEqual(["Fehler beim Öffnen", expect.stringContaining("lucide-triangle-alert")]);
  });
});

describe("SaveNotice", () => {
  const host = document.createElement("div");
  let root: Root;
  beforeEach(() => {
    root = createRoot(host);
  });
  afterEach(() => act(async () => root.unmount()));

  const ready: CoreState = { ...initialCoreState, status: "ready" };
  const show = (
    document: Partial<CoreState["document"]>,
    given: {
      failure?: string;
      saveFailure?: string;
      saving?: boolean;
      readOnly?: boolean;
      noAccess?: boolean;
      restarting?: boolean;
    } = {},
  ) =>
    act(async () =>
      root.render(
        <SaveNotice
          document={documentStatusOf(
            { ...ready, document: { ...ready.document, ...document } },
            { finished: false, restarting: given.restarting ?? false },
          )}
          failure={given.failure ?? null}
          saving={given.saving ?? false}
          saveFailure={given.saveFailure ?? null}
          readOnly={given.readOnly ?? false}
          noAccess={given.noAccess ?? false}
        />,
      ),
    );
  const line = () => host.querySelector('[role="status"]');

  it("steht leer da, solange alles gelingt, und sagt nichts vom Speichern", async () => {
    await show({});
    const before = line();
    expect(before?.textContent).toBe("");
    await show({ modified: true });
    await show({ modified: true }, { saving: true });
    expect(line()?.textContent).toBe("");
    await show({}, { saveFailure: "Nicht gespeichert: voll" });
    expect(line()).toBe(before);
    expect(before?.textContent).toBe("Nicht gespeichert: voll");
  });

  it("zeigt, warum etwas scheiterte, auch während des nächsten Versuchs", async () => {
    await show({}, { saveFailure: "Nicht gespeichert: voll", saving: true });
    expect(line()?.textContent).toBe("Nicht gespeichert: voll");
    expect(line()?.className).not.toContain("sr-only");
    await show({}, { failure: "Die Datei ist beschädigt." });
    expect(line()?.textContent).toBe("Die Datei ist beschädigt.");
  });

  it("sagt Screenreadern, dass die Verbindung getrennt ist, und zeigt, dass sie beendet ist", async () => {
    await show({ connected: false });
    expect(line()?.textContent).toBe("Verbindung unterbrochen, verbindet neu …");
    expect(line()?.className).toBe("sr-only");
    await show({ connected: false, ended: true });
    expect(line()?.textContent).toBe("Seite neu laden: Bearbeiten beendet");
    expect(line()?.className).not.toContain("sr-only");
    // Wer nur ansieht, hat nichts bearbeitet.
    await show({ ended: true }, { readOnly: true });
    expect(line()?.textContent).toBe("Seite neu laden: Verbindung beendet");
  });

  it("sagt Screenreadern auch, dass der Server neu startet", async () => {
    await show({ connected: false }, { restarting: true });
    expect(line()?.textContent).toBe("Server wird neu gestartet, verbindet neu …");
    expect(line()?.className).toBe("sr-only");
  });

  it("sagt eine Trennung auch, solange ein Speicherfehler dasteht", async () => {
    await show({ connected: false }, { saveFailure: "Nicht gespeichert: voll" });
    expect(line()?.textContent).toBe("Nicht gespeichert: voll Verbindung unterbrochen, verbindet neu …");
    expect(line()?.querySelector(".sr-only")?.textContent).toContain("Verbindung unterbrochen");
  });

  it("sagt ohne Zugriff, ob etwas nicht gespeichert ist, statt „existiert nicht“", async () => {
    const lost = { saveFailure: "Nicht gespeichert: existiert nicht", noAccess: true };
    await show({ ended: true, connected: false }, lost);
    expect(line()?.textContent).toBe("Diese Datei gibt es nicht mehr, oder du hast keinen Zugriff mehr.");
    await show({ ended: true, modified: true }, lost);
    expect(line()?.textContent).toContain("Nicht alles ist gespeichert");
  });

  it("verspricht nach dem endgültigen Trennen keine neue Verbindung, auch wenn das Speichern scheiterte", async () => {
    await show({ connected: false, ended: true, modified: true }, { saveFailure: "Nicht gespeichert: voll" });
    expect(line()?.textContent).toBe("Nicht gespeichert: voll");
  });

  it("schweigt, wenn der Editor ausgefallen ist: Das sagt der Hinweis darunter", async () => {
    await show({ failed: true, connected: false }, { saveFailure: "Nicht gespeichert: voll" });
    expect(line()?.textContent).toBe("");
  });
});
