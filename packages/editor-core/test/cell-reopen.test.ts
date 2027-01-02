import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followCuts, REOPEN_PAUSE_MS, type ReopeningApi } from "../src/cell-reopen";

/** Die Engine einer Tabelle, soweit sie sich neu öffnet: Beim Schließen vergisst sie Ansicht, Zoom und Bilder. */
const fakeEngine = (sheets = ["Eins", "Zwei"]) => {
  const images: { current: Record<string, string> } = { current: { "media/a.png": "blob:a" } };
  const shown = { sheet: 0, selection: "A1" as unknown, top: { r1: 0, c1: 0 }, zoom: 1 };
  const log = { engine: 3, relay: 3, opened: 0 };
  const listening: boolean[] = [];
  const names = [...sheets];
  const retired: string[] = [];
  const viewOf = (name: string): ReopeningApi["wb"] => ({
    removeEventListeners: () => void retired.push(name),
    cellEditor: { removeEventListeners: () => void retired.push(`${name} Zelle`) },
    externalSelectionController: { wb: name },
    MobileTouchManager: { delegate: name },
    getWorksheet: () => ({
      model: {
        getName: () => names[shown.sheet] as string,
        selectionRange: { getLast: () => ({ clone: () => shown.selection as object }) },
      },
      getVisibleRange: () => shown.top,
      setSelection: (range) => {
        shown.selection = range;
      },
      scrollToCell: (r1, c1) => {
        shown.top = { r1, c1 };
      },
    }),
  });
  const frameManager = { isInitFrameManager: true };
  const api: ReopeningApi = {
    asc_CloseFile: () => {
      images.current = {};
      Object.assign(shown, { sheet: 0, selection: "A1", top: { r1: 0, c1: 0 }, zoom: 1 });
    },
    asc_getZoom: () => shown.zoom,
    asc_setZoom: (zoom) => {
      shown.zoom = zoom;
    },
    asc_getWorksheetsCount: () => names.length,
    asc_getWorksheetName: (index) => names[index] as string,
    asc_getActiveWorksheetIndex: () => shown.sheet,
    asc_showWorksheet: (index) => {
      shown.sheet = index;
    },
    asc_showComments: () => {},
    asc_Resize: () => {},
    onDocumentContentReady: () => void window.setInterval(() => {}, 40),
    CoAuthoringApi: {},
    controller: { init: () => void listening.push(frameManager.isInitFrameManager), vsbApi: {}, hsbApi: {} },
    frameManager,
    wb: viewOf("erste"),
  };
  const cuts = followCuts(api, {
    win: window,
    urls: {
      getUrls: () => images.current,
      addUrls: (urls) => void Object.assign(images.current, urls),
    },
    length: () => log.relay,
  });
  const open = () => {
    log.opened += 1;
    log.engine = log.relay;
    api.wb = viewOf(`Ansicht ${log.opened}`);
    api.controller.init();
    api.CoAuthoringApi = { onChangesIndex };
    api.onDocumentContentReady();
    cuts.opened();
  };
  // cell/api.js: Hat sie mehr Änderungen als das Protokoll, öffnet sie neu.
  const onChangesIndex = (length: number) => {
    if (length >= log.engine) return;
    api.asc_CloseFile?.();
    open();
  };
  const cutTo = (length: number) => {
    log.relay = length;
    api.CoAuthoringApi.onChangesIndex?.(length);
  };
  open();
  vi.advanceTimersByTime(0);
  return { api, shown, log, images, listening, names, retired, cutTo };
};

describe("followCuts", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("zeigt nach dem Neuöffnen dieselbe Stelle und die Bilder", () => {
    const { shown, images, log, cutTo } = fakeEngine();
    const place = { sheet: 1, selection: "H200:J204", top: { r1: 186, c1: 2 }, zoom: 1.25 };
    Object.assign(shown, place);
    cutTo(2);
    expect(log.opened).toBe(2);
    expect(shown).toEqual(place);
    expect(images.current).toEqual({ "media/a.png": "blob:a" });
  });

  it("bleibt beim ersten Blatt, wenn das gezeigte zurückgenommen ist", () => {
    const { shown, names, cutTo } = fakeEngine();
    shown.sheet = 1;
    names.pop();
    cutTo(2);
    expect(shown.sheet).toBe(0);
  });

  it("öffnet bei mehreren Rückgängig schnell nacheinander nur zweimal und holt dann alle nach", () => {
    const { log, cutTo } = fakeEngine();
    for (const length of [2, 1, 0]) cutTo(length);
    expect(log).toEqual({ engine: 2, relay: 0, opened: 2 });
    vi.advanceTimersByTime(REOPEN_PAUSE_MS);
    expect(log).toEqual({ engine: 0, relay: 0, opened: 3 });
    vi.advanceTimersByTime(REOPEN_PAUSE_MS);
    expect(log.opened).toBe(3);
  });

  it("lässt von der alten Ansicht nichts zurück: keinen Zeitgeber, keinen zweiten Zuhörer", () => {
    const { api, listening, retired, log, cutTo } = fakeEngine();
    const old = api.wb;
    expect(vi.getTimerCount()).toBe(1);
    for (const length of [2, 1]) {
      cutTo(length);
      vi.advanceTimersByTime(REOPEN_PAUSE_MS);
    }
    expect(log.opened).toBe(3);
    // Der eine der Engine und die Pause nach dem letzten Öffnen ist um.
    expect(vi.getTimerCount()).toBe(1);
    expect(listening).toEqual([true, false, false]);
    expect(retired).toEqual(["Ansicht 1", "Ansicht 1 Zelle", "Ansicht 2", "Ansicht 2 Zelle"]);
    expect([old.externalSelectionController.wb, old.MobileTouchManager?.delegate]).toEqual([null, null]);
  });
});
