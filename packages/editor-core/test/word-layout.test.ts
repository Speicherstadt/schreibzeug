import { describe, expect, it } from "vitest";
import { type LayingOutDocument, layOutFully, layOutFullyNow } from "../src/word-layout";

/** Ein Dokument, dessen Umbruch noch `pages` Schritte braucht und danach die Seitenzahlen nachträgt. */
const laying = (pages: number) => {
  const steps: string[] = [];
  const cleared: (number | undefined)[] = [];
  const left = { pages };
  const document: LayingOutDocument = {
    FullRecalc: { Id: 1 },
    HdrFtrRecalc: { Id: null },
    RecalcInfo: { Paused: false },
    ContinueRecalculationLoop: (timer) => {
      steps.push(`page ${timer}`);
      left.pages -= 1;
      document.FullRecalc.Id = left.pages > 0 ? timer + 1 : null;
      if (left.pages === 0) document.HdrFtrRecalc.Id = 90;
    },
    private_RecalculateHdrFtrPageCountUpdate: () => {
      steps.push("page count");
      document.HdrFtrRecalc.Id = null;
    },
  };
  const win = { closed: false, clearTimeout: (timer?: number) => void cleared.push(timer) };
  const view = { isReader: false };
  const api = {
    isSaveFonts_Images: false,
    WordControl: { IsReaderMode: () => view.isReader, m_oLogicDocument: document },
  };
  return { document, win, api, view, steps, cleared };
};

describe("layOutFully", () => {
  it("takes every step the engine left to a timer, and the page count in the footers last", async () => {
    const { win, api, steps, cleared } = laying(3);
    await layOutFully(win, api);
    expect(steps).toEqual(["page 1", "page 2", "page 3", "page count"]);
    expect(cleared).toEqual([1, 2, 3, 90]);
  });

  /** Lädt die Engine Schriften für jemand anderen, hält sie einen laufenden Umbruch an, bis sie da sind. */
  const paused = () => {
    const laid = laying(2);
    laid.document.FullRecalc.Id = null;
    laid.document.RecalcInfo.Paused = true;
    return laid;
  };

  it("waits while the engine has paused the layout", async () => {
    const { document, win, api, steps } = paused();
    setTimeout(() => {
      document.RecalcInfo.Paused = false;
      document.FullRecalc.Id = 1;
    }, 60);
    await layOutFully(win, api);
    expect(steps).toEqual(["page 1", "page 2", "page count"]);
  });

  it.each([
    { view: "on the pages", isReader: false, expected: ["page 1", "page 2", "page count"] },
    { view: "in the mobile view", isReader: true, expected: [] },
  ])("waits for the fonts of a change of someone else, $view", async ({ isReader, expected }) => {
    const { document, win, api, view, steps } = laying(2);
    view.isReader = isReader;
    document.FullRecalc.Id = null;
    api.isSaveFonts_Images = true;
    const arrived = { fonts: false };
    setTimeout(() => {
      arrived.fonts = true;
      api.isSaveFonts_Images = false;
      document.FullRecalc.Id = 1;
    }, 60);
    await layOutFully(win, api);
    expect(arrived.fonts).toBe(true);
    expect(steps).toEqual(expected);
  });

  it("does not wait for that without a break for the browser, which would never end", () => {
    const { document, win, steps } = paused();
    layOutFullyNow(win, document);
    expect(steps).toEqual([]);
  });

  it("says so when it comes to no end", async () => {
    const { win, api } = laying(Number.POSITIVE_INFINITY);
    await expect(layOutFully(win, api, 20)).rejects.toThrow("not laid out in time");
  });

  it("ends with the document", async () => {
    const { win, api, steps } = laying(3);
    win.closed = true;
    await expect(layOutFully(win, api)).rejects.toThrow("The document was closed.");
    expect(steps).toHaveLength(1);
  });
});
