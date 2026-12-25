import { expect, test } from "vitest";
import { type FontLoadingApi, keepWaitingForFonts } from "../src/cell-fonts";

/** Wie die Engine lädt (common/GlobalLoaders.js LoadDocumentFonts2, cell/api.js asyncFontsDocumentEndLoaded). */
const engine = () => {
  const state = { isLoading: false };
  const end = () => {
    state.isLoading = false;
    api.asyncMethodCallback?.();
    api.asyncMethodCallback = undefined;
  };
  const api: FontLoadingApi = {
    asyncMethodCallback: undefined,
    FontLoader: { isWorking: () => state.isLoading },
    _loadFonts: (fonts, callback) => {
      api.asyncMethodCallback = callback;
      if (state.isLoading) return;
      // Fehlt keine Schrift, ist sie sofort fertig.
      if ((fonts as string[]).length === 0) end();
      else state.isLoading = true;
    },
  };
  keepWaitingForFonts(api);
  return { api, end };
};

test("what waits for a font still runs when something else asks for one meanwhile", () => {
  const { api, end } = engine();
  const ran: string[] = [];
  api._loadFonts(["Noto"], () => ran.push("Leiste"));
  api._loadFonts(["Arial"], () => ran.push("Schriftart"));
  end();
  expect(ran).toEqual(["Leiste", "Schriftart"]);
});

test("a callback that asks for fonts itself runs once", () => {
  const { api, end } = engine();
  const ran: string[] = [];
  api._loadFonts(["Noto"], () => {
    ran.push("außen");
    if (ran.length < 5) api._loadFonts([], () => ran.push("innen"));
  });
  end();
  expect(ran).toEqual(["außen", "innen"]);
});
