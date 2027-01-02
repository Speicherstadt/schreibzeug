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
  return { document, win, steps, cleared };
};

describe("layOutFully", () => {
  it("takes every step the engine left to a timer, and the page count in the footers last", async () => {
    const { document, win, steps, cleared } = laying(3);
    await layOutFully(win, document);
    expect(steps).toEqual(["page 1", "page 2", "page 3", "page count"]);
    expect(cleared).toEqual([1, 2, 3, 90]);
  });

  /** Kommt ein Bild von jemand anderem, hält die Engine den Umbruch an, bis es geladen ist. */
  const paused = () => {
    const laid = laying(2);
    laid.document.FullRecalc.Id = null;
    laid.document.RecalcInfo.Paused = true;
    return laid;
  };

  it("waits while the engine has paused the layout", async () => {
    const { document, win, steps } = paused();
    setTimeout(() => {
      document.RecalcInfo.Paused = false;
      document.FullRecalc.Id = 1;
    }, 60);
    await layOutFully(win, document);
    expect(steps).toEqual(["page 1", "page 2", "page count"]);
  });

  it("does not wait for that without a break for the browser, which would never end", () => {
    const { document, win, steps } = paused();
    layOutFullyNow(win, document);
    expect(steps).toEqual([]);
  });

  it("says so when it comes to no end", async () => {
    const { document, win } = laying(Number.POSITIVE_INFINITY);
    await expect(layOutFully(win, document, 20)).rejects.toThrow("not laid out in time");
  });

  it("ends with the document", async () => {
    const { document, win, steps } = laying(3);
    win.closed = true;
    await expect(layOutFully(win, document)).rejects.toThrow("The document was closed.");
    expect(steps).toHaveLength(1);
  });
});
