import { type CoreState, initialCoreState } from "@schreibzeug/editor-core";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EmbedProvider } from "../embed/bridge";
import { createEmbed } from "../embed/embed";
import { documentStatusOf, SaveStatus } from "./save-status";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SaveStatus ohne Verbindung", () => {
  const host = document.createElement("div");
  let root: Root;
  beforeEach(() => {
    root = createRoot(host);
  });
  afterEach(() => act(async () => root.unmount()));

  const show = (state: CoreState, saveFailure: string | null = null) =>
    act(async () =>
      root.render(
        <EmbedProvider embed={createEmbed(undefined)}>
          <SaveStatus
            document={documentStatusOf(state)}
            failure={null}
            saving={false}
            saveFailure={saveFailure}
            readOnly={false}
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
    expect(host.textContent).toBe("Bitte neu laden: Bearbeiten beendet");
    // Auch am Handy als Text, sonst bliebe dort nur ein Symbol; was zu tun ist, steht vorn, weil er dort abgeschnitten ist.
    expect(host.querySelector(".sr-only")).toBeNull();
  });

  it("rät erst zum Neuladen, wenn nichts mehr zu speichern ist", async () => {
    await show({ ...ended, document: { ...ended.document, modified: true } });
    expect(host.textContent).toBe("Nicht gespeicherte Änderungen");
  });

  it("nennt den angekündigten Neustart, sonst die unterbrochene Verbindung", async () => {
    const lost: CoreState = { ...ready, document: { ...ready.document, connected: false } };
    await show(lost);
    expect(host.textContent).toBe("Verbindung unterbrochen, verbindet neu …");
    await show({ ...lost, session: { ...lost.session, closing: true } });
    expect(host.textContent).toBe("Server wird neu gestartet, verbindet neu …");
    // Bis die Verbindung schließt, zählt der Stand der Datei.
    await show({ ...ready, session: { ...ready.session, closing: true } });
    expect(host.textContent).toBe("Gespeichert");
  });

  it("nennt zuerst, warum etwas nicht gespeichert ist", async () => {
    await show(ended, "Nicht gespeichert: voll");
    expect(host.textContent).toBe("Nicht gespeichert: voll");
  });
});
