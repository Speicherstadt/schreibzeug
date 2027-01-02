import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followCuts, REOPEN_PAUSE_MS, type ReopeningApi, reopenAfterCuts } from "../src/cell-reopen";

/** Was ein Schritt beim Rollen ist (cell/view/WorksheetView.js `getVScrollStep`): eine Zeile in Standardhöhe. */
const STEP = 20;
/** Jede dritte Zeile ist dreimal so hoch, die zehnte bis zwanzigste ausgeblendet. */
const heightOf = (row: number): number => (row >= 10 && row < 20 ? 0 : row % 3 === 0 ? 60 : STEP);
const topOf = (row: number) =>
  Array.from({ length: row }, (_, index) => heightOf(index)).reduce((sum, height) => sum + height, 0);
const rowAt = (y: number): number => {
  const rows = Array.from({ length: 500 }, (_, row) => row);
  return rows.findLast((row) => heightOf(row) > 0 && topOf(row) <= y) ?? 0;
};

/** Die Engine einer Tabelle, soweit sie sich neu öffnet: Beim Schließen vergisst sie Ansicht, Zoom und Bilder. */
const fakeEngine = () => {
  const images: { current: Record<string, string> } = { current: { "media/a.png": "blob:a" } };
  /** `x` und `y`: wie weit gerollt ist, in Pixeln. */
  const shown = { sheet: 0, selection: "A1" as unknown, x: 0, y: 0, zoom: 1 };
  const log = { engine: 3, relay: 3, opened: 0 };
  const listening: boolean[] = [];
  const sheets = [
    { id: "s1", name: "Eins", aComments: [] as { asc_getId(): string }[] },
    { id: "s2", name: "Zwei", aComments: [] as { asc_getId(): string }[] },
  ];
  const retired: string[] = [];
  /** Was mit dem Zurücknehmen anders wird. */
  const whenClosed: (() => void)[] = [];
  const viewOf = (name: string): ReopeningApi["wb"] => ({
    removeEventListeners: () => void retired.push(name),
    cellEditor: { removeEventListeners: () => void retired.push(`${name} Zelle`) },
    externalSelectionController: { wb: name },
    MobileTouchManager: { delegate: name },
    getWorksheet: () => ({
      model: {
        getName: () => sheets[shown.sheet]?.name ?? "",
        selectionRange: { getLast: () => ({ clone: () => shown.selection as object }) },
      },
      getVisibleRange: () => ({ r1: rowAt(shown.y), c1: Math.floor(shown.x / STEP) }),
      setSelection: (range) => {
        shown.selection = range;
      },
      scrollVertical: (steps) => {
        shown.y += steps * STEP;
      },
      scrollHorizontal: (steps) => {
        shown.x += steps * STEP;
      },
      getVScrollStep: () => STEP,
      getHScrollStep: () => STEP,
      _rowDiffToSmooth: (from, to) => (topOf(from) - topOf(to)) / STEP,
      _colDiffToSmooth: (from, to) => from - to,
      getScrollCorrect: () => shown.y - topOf(rowAt(shown.y)),
      getHorizontalScrollCorrect: () => shown.x % STEP,
    }),
  });
  const frameManager = { isInitFrameManager: true };
  const api: ReopeningApi = {
    asc_CloseFile: () => {
      images.current = {};
      for (const run of whenClosed) run();
      Object.assign(shown, { sheet: 0, selection: "A1", x: 0, y: 0, zoom: 1 });
    },
    asc_getZoom: () => shown.zoom,
    asc_setZoom: (zoom) => {
      shown.zoom = zoom;
    },
    asc_getWorksheetsCount: () => sheets.length,
    asc_getWorksheetName: (index) => sheets[index]?.name ?? "",
    asc_getWorksheetId: (index) => sheets[index]?.id ?? "",
    wbModel: { aComments: [], getWorksheet: (index) => sheets[index] ?? { aComments: [] } },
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
  const urls = {
    getUrls: () => images.current,
    addUrls: (added: Record<string, string>) => void Object.assign(images.current, added),
  };
  return { api, shown, log, images, listening, sheets, retired, whenClosed, viewOf, urls };
};

const opened = (engine: ReturnType<typeof fakeEngine>, whenOpen: () => void) => {
  const { api, log, viewOf } = engine;
  const open = () => {
    log.opened += 1;
    log.engine = log.relay;
    api.wb = viewOf(`Ansicht ${log.opened}`);
    api.controller.init();
    api.CoAuthoringApi = { onChangesIndex };
    api.onDocumentContentReady();
    whenOpen();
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
  return { ...engine, cutTo };
};

const start = () => {
  const engine = fakeEngine();
  const { api, urls, log } = engine;
  const cuts = followCuts(api, { win: window, urls, length: () => log.relay });
  return opened(engine, () => cuts.opened());
};

describe("followCuts", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("zeigt nach dem Neuöffnen dieselbe Stelle und die Bilder, auch zwischen hohen und ausgeblendeten Zeilen", () => {
    const { shown, images, log, cutTo } = start();
    // Ein Stück der obersten Zeile und der ersten Spalte ist abgeschnitten.
    const place = { sheet: 1, selection: "H40:J44", x: 47, y: topOf(36) + 13, zoom: 1.25 };
    Object.assign(shown, place);
    for (const length of [2, 1]) {
      cutTo(length);
      vi.advanceTimersByTime(REOPEN_PAUSE_MS);
      expect(shown).toEqual(place);
    }
    expect(log.opened).toBe(3);
    expect(images.current).toEqual({ "media/a.png": "blob:a" });
  });

  it("bleibt auf dem Blatt, dessen neuer Name zurückgenommen ist", () => {
    const { shown, sheets, whenClosed, cutTo } = start();
    shown.sheet = 1;
    Object.assign(sheets[1] ?? {}, { name: "Umbenannt" });
    whenClosed.push(() => Object.assign(sheets[1] ?? {}, { name: "Zwei" }));
    cutTo(2);
    expect(shown.sheet).toBe(1);
  });

  it("bleibt beim ersten Blatt, wenn das gezeigte zurückgenommen ist", () => {
    const { shown, sheets, cutTo } = start();
    shown.sheet = 1;
    sheets.pop();
    cutTo(2);
    expect(shown.sheet).toBe(0);
  });

  it("öffnet bei mehreren Rückgängig schnell nacheinander nur zweimal und holt dann alle nach", () => {
    const { log, cutTo } = start();
    for (const length of [2, 1, 0]) cutTo(length);
    expect(log).toEqual({ engine: 2, relay: 0, opened: 2 });
    vi.advanceTimersByTime(REOPEN_PAUSE_MS);
    expect(log).toEqual({ engine: 0, relay: 0, opened: 3 });
    vi.advanceTimersByTime(REOPEN_PAUSE_MS);
    expect(log.opened).toBe(3);
  });

  it("lässt von der alten Ansicht nichts zurück: keinen Zeitgeber, keinen zweiten Zuhörer", () => {
    const { api, listening, retired, log, cutTo } = start();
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

it("nimmt einen zurückgenommenen Kommentar aus der Liste: Die Engine meldet nur, welche es gibt", () => {
  vi.useFakeTimers();
  const engine = fakeEngine();
  const { api, urls, log, sheets } = engine;
  const whenOpen: (() => void)[] = [];
  const dispatch = vi.fn();
  reopenAfterCuts(
    Object.assign(window, { AscCommon: { g_oDocumentUrls: urls } }),
    Object.assign(api, { asc_registerCallback: (_: string, run: () => void) => void whenOpen.push(run) }),
    { get: () => ({ session: { seen: log.relay }, comments: [{ id: "bleibt" }, { id: "weg" }] }) },
    dispatch,
  );
  sheets[1]?.aComments.push({ asc_getId: () => "bleibt" }, { asc_getId: () => "weg" });
  const { cutTo } = opened(engine, () => {
    for (const run of whenOpen) run();
  });
  expect(dispatch).not.toHaveBeenCalled();
  sheets[1]?.aComments.pop();
  cutTo(2);
  expect(dispatch.mock.calls).toEqual([[{ type: "commentsRemoved", ids: ["weg"] }]]);
  vi.useRealTimers();
});
