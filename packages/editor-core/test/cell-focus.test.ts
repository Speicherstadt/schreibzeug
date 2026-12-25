import { expect, it } from "vitest";
import { FORMULA_INPUT_ID, NAME_BOX_ID, returnFocusToSheet } from "../src/cell-focus";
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
