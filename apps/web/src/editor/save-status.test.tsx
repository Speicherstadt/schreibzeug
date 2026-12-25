import { type CoreState, initialCoreState } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EmbedProvider } from "../embed/bridge";
import { createEmbed } from "../embed/embed";
import { documentStatusOf, SaveStatus } from "./save-status";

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
            document={documentStatusOf(state, { finished })}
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
    expect(host.textContent).toBe("Seite neu laden: Bearbeiten beendet");
    // Auch am Handy als Text, sonst bliebe dort nur ein Symbol; dort nur, was zu tun ist.
    expect(host.querySelector(".sr-only")).toBeNull();
    expect(host.querySelector(".hidden")?.textContent).toBe(": Bearbeiten beendet");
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
    expect(host.textContent).toBe("Nicht gespeicherte Änderungen");
    // Der Rest ist in einer Version; die Engine meldet ihn trotzdem weiter als ungesendet.
    await show({ ...ended, document: { ...ended.document, modified: true } }, null, { finished: true });
    expect(host.textContent).toBe("Seite neu laden: Bearbeiten beendet");
    expect(host.querySelector("[data-modified]")?.getAttribute("data-modified")).toBe("false");
  });

  it("bleibt dabei, wenn danach auch der Socket zugeht, und sagt es auch beim Ansehen", async () => {
    // Nach `drop` schließt das Relay den Socket (hub.ts eject), und die Engine beginnt „Disconnect“ erneut.
    await show({ ...ended, document: { ...ended.document, connected: false } });
    expect(host.textContent).toBe("Seite neu laden: Bearbeiten beendet");
    // Wer nur ansieht, hat nichts bearbeitet.
    await show(ended, null, { readOnly: true });
    expect(host.textContent).toBe("Seite neu laden: Verbindung beendet");
    expect(host.querySelector(".hidden")?.textContent).toBe(": Verbindung beendet");
  });

  it("wartet, bis ein laufendes Speichern fertig ist", async () => {
    await show(ended, null, { saving: true });
    expect(host.textContent).toBe("Speichert …");
  });

  it("nennt ohne Zugriff nur noch diesen, und ob etwas verloren geht", async () => {
    // Der letzte Versuch zu speichern scheitert dann auch, sein Grund wäre nur „existiert nicht“.
    const unsaved = { ...ended, document: { ...ended.document, modified: true } };
    await show(unsaved, "Nicht gespeichert: existiert nicht", { noAccess: true });
    expect(host.textContent).toBe("Kein Zugriff mehr: nicht alles gespeichert");
    expect(host.querySelector(".hidden")?.textContent).toBe(": nicht alles gespeichert");
    await show(ended, null, { noAccess: true });
    expect(host.textContent).toBe("Kein Zugriff mehr");
  });

  it("nennt zuerst, warum etwas nicht gespeichert ist", async () => {
    await show(ended, "Nicht gespeichert: voll");
    expect(host.textContent).toBe("Nicht gespeichert: voll");
  });
});
