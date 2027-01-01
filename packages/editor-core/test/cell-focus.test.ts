import { describe, expect, it, vi } from "vitest";
import {
  FORMULA_INPUT_ID,
  lockFormulaBarWhileViewing,
  NAME_BOX_ID,
  returnFocusToSheet,
} from "../src/cell-focus";
import type { CellEngineApi, CellWindow } from "../src/engine-types";

/**
 * Bis die Tabelle geladen ist, hat die Engine weder `wb` (cell/api.js) noch ein Eingabefeld (common/apiBase.js
 * getFocusElement, g_inputContext); der Rahmen ist da schon zu sehen und anzuklicken.
 */
it("leaves clicks alone while the spreadsheet loads", () => {
  document.body.innerHTML = `<input id="${NAME_BOX_ID}"><textarea id="${FORMULA_INPUT_ID}"></textarea><div id="editor_sdk"></div>`;
  const loading = {
    wb: null,
    asc_registerCallback: () => {},
    getFocusElement: () => {
      throw new TypeError("no input yet");
    },
  } as unknown as CellEngineApi;
  const thrown: unknown[] = [];
  window.addEventListener("error", (event) => {
    event.preventDefault();
    thrown.push(event.error);
  });
  returnFocusToSheet(window as unknown as CellWindow, loading, false);
  for (const id of [NAME_BOX_ID, FORMULA_INPUT_ID]) {
    const field = document.getElementById(id);
    field?.focus();
    expect(document.activeElement).toBe(field);
    document.getElementById("editor_sdk")?.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    field?.blur();
  }
  expect(thrown).toEqual([]);
});

describe("lockFormulaBarWhileViewing", () => {
  /** Die Engine, so weit es die Leiste angeht: `canEdit` wie in common/apiBase.js. */
  const engine = () => {
    document.body.innerHTML = `<textarea id="${FORMULA_INPUT_ID}"></textarea>`;
    const bar = document.querySelector("textarea") as HTMLTextAreaElement;
    const listeners: Record<string, () => void> = {};
    const now = { isViewMode: false, restrictions: 0, isOpened: false };
    const api = {
      wb: { cellEditor: now },
      canEdit: () => !now.isViewMode && now.restrictions === 0,
      getViewMode: () => now.isViewMode,
      asc_setViewMode: (isViewMode: boolean) => {
        now.isViewMode = isViewMode;
      },
      asc_registerCallback: (name: string, listener: () => void) => {
        listeners[name] = listener;
      },
    } as unknown as CellEngineApi;
    lockFormulaBarWhileViewing(window as unknown as CellWindow, api);
    const restrict = (restrictions: number) => {
      now.restrictions = restrictions;
      listeners.asc_onChangeRestrictions?.();
    };
    const edit = (isOpened: boolean) => {
      now.isOpened = isOpened;
      listeners.asc_onEditCell?.();
    };
    return { bar, api, restrict, edit };
  };

  it("follows the view mode, whoever sets it", () => {
    const { bar, api } = engine();
    expect(bar.readOnly).toBe(false);
    // Wie die Engine selbst nach einem Fehler (common/apiBase.js asc_coAuthoringDisconnect).
    api.asc_setViewMode(true);
    expect(bar.readOnly).toBe(true);
    api.asc_setViewMode(false);
    expect(bar.readOnly).toBe(false);
  });

  it("is locked while the connection is down, and begins an entry with the first input once it is back", () => {
    const { bar, restrict, edit } = engine();
    // Wie cell/view/WorkbookView.js: Eine Bearbeitung beginnt mit dem Ereignis `focus`.
    const begun = vi.fn(() => edit(true));
    restrict(128);
    expect(bar.readOnly).toBe(true);
    bar.focus();
    bar.addEventListener("focus", begun);
    restrict(0);
    expect(bar.readOnly).toBe(false);
    // Von selbst beginnt keine, sie sperrte die Zelle für andere.
    expect(begun).not.toHaveBeenCalled();
    const input = new InputEvent("beforeinput", { cancelable: true });
    bar.dispatchEvent(input);
    bar.dispatchEvent(new InputEvent("beforeinput", { cancelable: true }));
    expect(begun).toHaveBeenCalledOnce();
    expect(input.defaultPrevented).toBe(false);
  });

  it("takes no input when the engine begins no entry, e.g. in a protected cell", () => {
    const { bar } = engine();
    const input = new InputEvent("beforeinput", { cancelable: true });
    bar.dispatchEvent(input);
    expect(input.defaultPrevented).toBe(true);
  });

  it("hands over what was typed into an open entry while the connection was down", () => {
    const { bar, restrict, edit } = engine();
    edit(true);
    restrict(128);
    bar.dispatchEvent(new InputEvent("input"));
    const read = vi.fn();
    bar.addEventListener("input", read);
    restrict(0);
    expect(read).toHaveBeenCalledOnce();
    // Ohne neuen Text nicht noch einmal: Die Engine ersetzt dabei den ganzen Inhalt.
    restrict(128);
    restrict(0);
    expect(read).toHaveBeenCalledOnce();
  });

  it.each(["insertLineBreak", "insertParagraph"])("begins no entry with Enter (%s)", (inputType) => {
    const { bar, edit } = engine();
    const begun = vi.fn(() => edit(true));
    bar.addEventListener("focus", begun);
    const enter = new InputEvent("beforeinput", { cancelable: true, inputType });
    bar.dispatchEvent(enter);
    expect(begun).not.toHaveBeenCalled();
    expect(enter.defaultPrevented).toBe(true);
  });

  /** Zählt, wie oft die Engine den Text des Feldes ab jetzt bekommt. */
  const countReads = (bar: HTMLTextAreaElement) => {
    const read = vi.fn();
    bar.addEventListener("input", read);
    return read;
  };

  it("hands nothing over once the entry has ended, nor to the next one", () => {
    const { bar, restrict, edit } = engine();
    edit(true);
    restrict(128);
    bar.dispatchEvent(new InputEvent("input"));
    edit(false);
    const read = countReads(bar);
    restrict(0);
    edit(true);
    restrict(128);
    restrict(0);
    expect(read).not.toHaveBeenCalled();
  });

  it("does not hand over what the engine has read already", () => {
    const { bar, restrict, edit } = engine();
    edit(true);
    bar.dispatchEvent(new InputEvent("input"));
    const read = countReads(bar);
    restrict(128);
    restrict(0);
    expect(read).not.toHaveBeenCalled();
  });

  it("hands over only when no restriction is left", () => {
    const { bar, restrict, edit } = engine();
    edit(true);
    restrict(128);
    bar.dispatchEvent(new InputEvent("input"));
    const read = countReads(bar);
    restrict(64);
    expect(read).not.toHaveBeenCalled();
    restrict(0);
    expect(read).toHaveBeenCalledOnce();
  });

  it("takes no focus when the connection is back and the focus is elsewhere", () => {
    const { bar, restrict } = engine();
    const sheet = document.body.appendChild(document.createElement("textarea"));
    restrict(128);
    sheet.focus();
    restrict(0);
    expect(bar.readOnly).toBe(false);
    expect(document.activeElement).toBe(sheet);
  });

  it("lets an open entry go on, and is locked after it", () => {
    const { bar, restrict, edit } = engine();
    edit(true);
    restrict(128);
    expect(bar.readOnly).toBe(false);
    edit(false);
    expect(bar.readOnly).toBe(true);
  });

  it("is locked when the connection ends for good right after an interruption", () => {
    const { bar, api, restrict, edit } = engine();
    // Wie cell/view/WorkbookView.js: Der Fokus beginnt eine Bearbeitung, wenn die Engine Änderungen zulässt.
    bar.addEventListener("focus", () => api.canEdit() && edit(true));
    restrict(128);
    bar.focus();
    // common/apiBase.js onDisconnect: erst endet die Unterbrechung, gleich danach kommt der Ansichtsmodus.
    restrict(0);
    api.asc_setViewMode(true);
    expect(bar.readOnly).toBe(true);
  });

  it("lets no entry go on that can no longer be taken over", () => {
    const { bar, api, edit } = engine();
    edit(true);
    api.asc_setViewMode(true);
    expect(bar.readOnly).toBe(true);
    // Weitere Ereignisse der offenen Bearbeitung geben das Feld nicht wieder frei.
    edit(true);
    expect(bar.readOnly).toBe(true);
  });
});
