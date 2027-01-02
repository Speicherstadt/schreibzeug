import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, type ReactNode, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EmbedProvider } from "../embed/bridge";
import { createEmbed } from "../embed/embed";
import { m } from "../paraglide/messages";
import { EditorHeader } from "./editor-header";
import type { FileActions } from "./file-menu";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** So sagt es der letzte Versuch, nachdem die Engine endgültig getrennt ist (use-document-save.ts). */
const RELOAD_ADVICE = m.use_document_save_ended({ reason: "Keine Rechte." });

const host = document.createElement("div");
let root: Root;

type Access = Pick<FileActions, "noAccess" | "onOnlyViewing" | "onReplaced">;

/** `failed`: Die Engine fällt aus, während gefragt wird. */
type Change = {
  access: Access;
  failed?: boolean;
  modified?: boolean;
  saving?: boolean;
  isAside?: boolean;
  readOnly?: boolean;
};

const opened: { change?: (change: Change) => void } = {};

/** Ein Editor, der endgültig getrennt ist und dessen Rest sich nicht speichern lässt. */
const Editor = () => {
  const [change, setChange] = useState<Change>({ access: {} });
  const {
    access,
    failed = false,
    modified = true,
    saving = false,
    readOnly = false,
    isAside = false,
  } = change;
  const failure = isAside ? m.use_document_save_aside() : RELOAD_ADVICE;
  opened.change = setChange;
  return (
    <EditorHeader
      name="a.docx"
      format="docx"
      document={{
        status: "ready",
        modified,
        connected: false,
        ended: true,
        failed,
        pasting: false,
      }}
      failure={null}
      readOnly={readOnly}
      saving={{ save: async () => false, saving, failure, isAside }}
      ready
      file={{ onNew: () => {}, onReopen: () => {}, onClose: () => {}, ...access }}
      onDownload={() => {}}
      menus={[]}
      shortcuts={[]}
      unsaved={{
        isUnsaved: () => true,
        isTypedOn: () => true,
        canSave: () => false,
        save: async () => "failed",
      }}
      toolbar={null}
    />
  );
};

const open = async () => {
  const rootRoute = createRootRoute({
    component: () => (
      <EmbedProvider embed={createEmbed(undefined)}>
        <Outlet />
      </EmbedProvider>
    ),
  });
  const at = (path: string, component: () => ReactNode) =>
    createRoute({ getParentRoute: () => rootRoute, path, component });
  const history = createMemoryHistory({ initialEntries: ["/edit"] });
  const router = createRouter({
    routeTree: rootRoute.addChildren([at("/edit", Editor), at("/shared", () => null)]),
    history,
  });
  await act(async () => router.load());
  await act(async () => root.render(<RouterProvider router={router as never} />));
  return history;
};

/** Jemand will gehen, und während der Rückfrage ändert sich der Zugriff. */
const leaveUnsaved = async (access: Access, failed = false) => {
  const history = await open();
  await act(async () => history.push("/shared"));
  await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  await act(async () => opened.change?.({ access, failed }));
};

const dialog = () => document.querySelector("dialog[open]");
const reason = () => dialog()?.querySelector('[role="alert"]')?.textContent;

beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

it("rät beim Verlassen zur Kopie, solange das Dokument danach stehen bleibt", async () => {
  await leaveUnsaved({});
  expect(reason()).toBe(RELOAD_ADVICE);
});

it("rät beim Verlassen nicht zur Kopie, wenn die Datei beim Bleiben zum Ansehen neu öffnet", async () => {
  const onOnlyViewing = vi.fn();
  await leaveUnsaved({ onOnlyViewing });
  expect(onOnlyViewing).not.toHaveBeenCalled();
  expect(reason()).toBe(m.edit_page_only_viewing());
});

it("rät beim Verlassen ohne Zugriff nicht zum Neuladen: Danach wäre auch das Dokument weg", async () => {
  await leaveUnsaved({ noAccess: true });
  expect(reason()).toBe(m.save_status_no_access_unsaved());
});

it("rät nach einem Ausfall der Engine weiter zur Kopie: Dann bleibt das Dokument stehen", async () => {
  const onOnlyViewing = vi.fn();
  await leaveUnsaved({ onOnlyViewing }, true);
  expect(reason()).toBe(RELOAD_ADVICE);
});

describe("wenn eine andere Version an die Stelle der offenen trat", () => {
  const replace = async (change: Omit<Change, "access">) => {
    const onReplaced = vi.fn();
    await open();
    await act(async () => opened.change?.({ access: { onReplaced }, ...change }));
    return onReplaced;
  };

  it("öffnet er sie, sobald hier nichts mehr ungespeichert ist", async () => {
    expect(await replace({ modified: false })).toHaveBeenCalledTimes(1);
    expect(await replace({ modified: true, readOnly: true })).toHaveBeenCalledTimes(1);
  });

  it("bleibt das Dokument stehen, solange etwas nur hier steht oder die Engine ausgefallen ist", async () => {
    expect(await replace({ modified: true })).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="save-notice"]')?.textContent).toBe(
      m.edit_page_replaced_unsaved(),
    );
    expect(await replace({ modified: false, saving: true })).not.toHaveBeenCalled();
    expect(await replace({ modified: false, failed: true })).not.toHaveBeenCalled();
  });

  it("bleibt es stehen, wenn die letzte Kopie nur eine ältere Version ist: Sonst verschwände der Hinweis darauf", async () => {
    expect(await replace({ modified: false, isAside: true })).not.toHaveBeenCalled();
    expect(document.querySelector('[data-testid="save-notice"]')?.textContent).toBe(
      m.use_document_save_aside(),
    );
  });
});
