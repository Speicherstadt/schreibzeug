import { expect, it } from "vitest";
import {
  FORMULA_INPUT_ID,
  lockFormulaBarInViewMode,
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

it("lets the formula bar be written in only while the engine may edit", () => {
  document.body.innerHTML = `<textarea id="${FORMULA_INPUT_ID}"></textarea>`;
  const bar = document.querySelector("textarea");
  const modes: boolean[] = [];
  const api = {
    asc_setViewMode: (isViewMode: boolean) => modes.push(isViewMode),
  } as unknown as CellEngineApi;
  lockFormulaBarInViewMode(window as unknown as CellWindow, api);
  expect(bar?.readOnly).toBe(false);
  // Wie die Engine selbst nach einem Fehler (common/apiBase.js asc_coAuthoringDisconnect).
  api.asc_setViewMode(true);
  expect(bar?.readOnly).toBe(true);
  api.asc_setViewMode(false);
  expect(bar?.readOnly).toBe(false);
  expect(modes).toEqual([true, false]);
});
