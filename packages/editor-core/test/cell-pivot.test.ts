import { describe, expect, it, vi } from "vitest";
import {
  createPivotCommands,
  namePivotValues,
  newSheetName,
  readPivot,
  VALUES_FIELD,
} from "../src/cell-pivot";
import { ENGLISH_TEXTS } from "../src/engine-texts";
import type { CellEngineApi, EngineCellInfo, EnginePivotTable, EnginePivotValue } from "../src/engine-types";

/** common/errorCodes.js PivotLabledColumns */
const NO_HEADINGS = -313;

const Asc = {
  c_oAscDataConsolidateFunction: { Average: 1, Count: 3, Max: 4, Min: 5, Sum: 9 },
  c_oAscSelectionDialogType: { Chart: 2, PivotTableData: 6 },
  c_oAscError: {
    ID: {
      No: 0,
      MaxDataSeriesError: -91,
      MoreOneTypeDataValidate: -96,
      DataRangeError: -75,
    },
  },
  CT_DataField: function FakeDataField() {
    return dataValue(-1, null, null);
  } as unknown as new () => EnginePivotValue,
};

/** The names the app gives in German (apps/web engine-texts.ts), as German Excel has them. */
const GERMAN_SUMMARIES = { sum: "Summe", count: "Anzahl", average: "Mittelwert", max: "Max", min: "Min" };
const valueName = (summary: keyof typeof GERMAN_SUMMARIES, field: string) =>
  `${GERMAN_SUMMARIES[summary]} von ${field}`;

const calls: unknown[][] = [];
const record =
  (name: string) =>
  (...args: unknown[]) => {
    // The api and the table itself are left out; what is recorded are the numbers passed.
    calls.push([name, ...args.filter((arg) => typeof arg === "number")]);
  };

/** A value of the table, or a change to one, keeping what is set on it. */
function dataValue(field: number, name: string | null, subtotal: number | null): EnginePivotValue {
  const value = {
    name,
    subtotal,
    asc_getIndex: () => field,
    asc_getName: () => value.name,
    asc_getSubtotal: () => value.subtotal,
    asc_setName: (next: string) => {
      value.name = next;
    },
    asc_setSubtotal: (next: number) => {
      value.subtotal = next;
    },
    asc_set: (_api: unknown, _pivot: unknown, index: number, change: EnginePivotValue) =>
      calls.push(["set", index, change.asc_getName(), change.asc_getSubtotal()]),
  };
  return value;
}

const indexes = (values: number[]) => values.map((index) => ({ asc_getIndex: () => index }));

/** Source columns Datum, Kunde, Betrag; Kunde in the rows, Datum as a filter, "Summe von Betrag". */
const pivotTable = (
  values: EnginePivotValue[] = [dataValue(2, "Summe von Betrag", 9)],
): EnginePivotTable => ({
  asc_getCacheFields: () => ["Datum", "Kunde", "Betrag"].map((name) => ({ asc_getName: () => name })),
  asc_getPivotFields: () => [null, "", null].map((name) => ({ asc_getName: () => name })),
  asc_getRowFields: () => indexes([1]),
  asc_getColumnFields: () => indexes(values.length > 1 ? [VALUES_FIELD] : []),
  asc_getPageFields: () => indexes([0]),
  asc_getDataFields: () => values,
  asc_addField: record("addField"),
  asc_removeField: record("removeField"),
  asc_moveToRowField: record("toRows"),
  asc_moveToColField: record("toColumns"),
  asc_moveToPageField: record("toFilters"),
  asc_moveToDataField: record("toValues"),
  asc_refresh: record("refresh"),
});

const info = (pivot: EnginePivotTable | null) =>
  ({ asc_getPivotTableInfo: () => pivot }) as unknown as EngineCellInfo;

/**
 * Wie sdkjs cell/api.js asc_insertPivotNewWorksheet: Sie fragt nach der Sperre, legt die Tabelle mit der Antwort an und
 * fragt dafür noch einmal, auf dem neuen Blatt. Einen Bereich ohne Überschriften (hier: ohne „!“) nimmt sie nicht, und
 * nur die volle Prüfung sagt es vorher (common/editorscommon.js checkDataRange).
 */
const fakeApi = (pivot: EnginePivotTable | null, range = "Preise!$A$1:$D$4", check = 0) => {
  const sheets = ["Preise", "Pivot1"];
  const isLocked = { current: false };
  const collaborativeEditing = {
    lock: (_wanted: object[], answer?: (isGranted: boolean) => void) => {
      answer?.(!isLocked.current);
      return true;
    },
    getLockIntersection: () => false,
    getCollaborativeEditing: () => true,
    Set_GlobalLock: () => {},
    onStartCheckLock: () => {},
    addCheckLock: () => {},
    onCallbackAskLock: (_result: object, answer?: (isGranted: boolean) => void) => answer?.(true),
  };
  const api = {
    collaborativeEditing,
    asc_closeCellEditor: () => true,
    asc_getCellEditMode: () => false,
    isLongAction: () => false,
    asc_getWorksheetId: (index: number) => sheets[index],
    asc_getCellInfo: () => info(pivot),
    asc_getAddPivotTableOptions: () => ({ asc_getRange: () => range }),
    asc_checkDataRange: (_dialog: number, source: string, full: boolean) =>
      check || (full && !source.includes("!") ? NO_HEADINGS : 0),
    asc_getWorksheetsCount: () => sheets.length,
    asc_getWorksheetName: (index: number) => sheets[index],
    asc_insertPivotNewWorksheet: (source: string, name: string) => {
      if (!source.includes("!")) return;
      collaborativeEditing.lock([{}], (isGranted) => {
        if (!isGranted) return;
        sheets.push(name);
        collaborativeEditing.lock([{}], (isPlaced) => isPlaced && calls.push(["insert", source, name]));
      });
    },
  } as unknown as CellEngineApi;
  return Object.assign(api, { collaborativeEditing, isLocked });
};

describe("the pivot table at the active cell", () => {
  it("lists the source's columns and what sits in each area", () => {
    expect(readPivot(info(pivotTable()), Asc)).toEqual({
      fields: [
        { index: 0, name: "Datum", used: true },
        { index: 1, name: "Kunde", used: true },
        { index: 2, name: "Betrag", used: true },
      ],
      items: [
        { field: 0, name: "Datum", area: "filters" },
        { field: 1, name: "Kunde", area: "rows" },
        { field: 2, name: "Summe von Betrag", area: "values", value: { index: 0, summary: "sum" } },
      ],
    });
  });

  it("shows the Werte entry once there are two values", () => {
    const state = readPivot(
      info(pivotTable([dataValue(2, "Summe von Betrag", 9), dataValue(1, "x", 3)])),
      Asc,
    );
    expect(state?.items.find((item) => item.area === "columns")).toEqual({
      field: VALUES_FIELD,
      name: "Werte",
      area: "columns",
    });
    expect(state?.items.at(-1)?.value).toEqual({ index: 1, summary: "count" });
  });

  it("is null outside a pivot table", () => {
    expect(readPivot(info(null), Asc)).toBeNull();
  });
});

/** cell/model/PivotTables.js asc_getDataFields, asc_getRowFields …: Die Engine gibt für eine leere Liste `false` zurück. */
it("reads a pivot table whose last value, row or column is gone", () => {
  const empty = {
    ...pivotTable(),
    asc_getRowFields: () => false,
    asc_getColumnFields: () => false,
    asc_getPageFields: () => false,
    asc_getDataFields: () => false,
  } as unknown as EnginePivotTable;
  expect(readPivot(info(empty), Asc)?.items).toEqual([]);
});

describe("the name of a new value", () => {
  /** cell/model/PivotTables.js CT_pivotTableDefinition mit den Namen der Werte, die es schon gibt. */
  const nameFor = (taken: string[], field: string, subtotal: number) => {
    class Table {
      dataFields = { checkDuplicateName: (name: string) => taken.includes(name) };
      getPivotFieldName = (index: number) => [field][index] ?? "";
      getNewDataFieldName(_value: object, _index: number) {
        return "Sum von Betrag";
      }
    }
    namePivotValues({ Asc: { ...Asc, CT_pivotTableDefinition: Table } }, valueName);
    return new Table().getNewDataFieldName({ subtotal }, 0);
  };

  it("is in the language of the interface from the start", () => {
    expect(nameFor([], "Betrag", 9)).toBe("Summe von Betrag");
    expect(nameFor(["Umsatz gesamt"], "Kunde", 3)).toBe("Anzahl von Kunde");
  });

  it("is one no other value has", () => {
    expect(nameFor(["Summe von Betrag"], "Betrag", 9)).toBe("Summe von Betrag2");
    expect(nameFor(["Summe von Betrag", "Summe von Betrag2"], "Betrag", 9)).toBe("Summe von Betrag3");
    expect(nameFor(["Summe von 2026"], "2026", 9)).toBe("Summe von 2026_2");
  });
});

describe("the pivot commands", () => {
  it("make a table of the range on a new sheet with a free name", async () => {
    calls.length = 0;
    let changed = 0;
    const commands = createPivotCommands(
      fakeApi(pivotTable()),
      Asc,
      () => {
        changed += 1;
      },
      valueName,
    );
    expect(commands.sourceRange()).toBe("Preise!$A$1:$D$4");
    await expect(commands.insert("Preise!$A$1:$D$4")).resolves.toBe("done");
    expect(calls).toEqual([["insert", "Preise!$A$1:$D$4", "Pivot2"]]);
    expect(changed).toBe(1);
    expect(newSheetName(["Tabelle1"])).toBe("Pivot1");
  });

  it("refuse a range that is not one, also right after one that was", async () => {
    const noRange = createPivotCommands(fakeApi(null, "", -75), Asc, () => {}, valueName);
    await expect(noRange.insert("Quatsch")).resolves.toBe("invalid");
    const commands = createPivotCommands(fakeApi(pivotTable()), Asc, () => {}, valueName);
    await expect(commands.insert("A1:B2")).resolves.toBe("invalid");
    await expect(commands.insert("Preise!$A$1:$D$4")).resolves.toBe("done");
    await expect(commands.insert("A1:B2")).resolves.toBe("invalid");
  });

  it("wait while another person holds a sheet, and make one table then", async () => {
    vi.useFakeTimers();
    calls.length = 0;
    const api = fakeApi(pivotTable());
    api.isLocked.current = true;
    const inserted = createPivotCommands(api, Asc, () => {}, valueName).insert("Preise!$A$1:$D$4");
    await vi.advanceTimersByTimeAsync(3_000);
    expect(calls).toEqual([]);
    api.isLocked.current = false;
    await vi.advanceTimersByTimeAsync(100);
    await expect(inserted).resolves.toBe("done");
    expect(calls).toEqual([["insert", "Preise!$A$1:$D$4", "Pivot2"]]);
    vi.useRealTimers();
  });

  // Die zweite Frage ginge ans Relay, wenn die Engine gerade speichert, erst danach. Hält dann jemand anderes ein Blatt,
  // bliebe ein leeres, und niemand sagte es (e2e/pivot-together.spec.ts).
  it("make the table although another person holds a sheet by the time the engine asks for the new one", async () => {
    calls.length = 0;
    const api = fakeApi(pivotTable());
    const { lock } = api.collaborativeEditing;
    const thenLocked: typeof lock = (wanted, answer) =>
      lock(wanted, (isGranted) => {
        api.isLocked.current = true;
        answer?.(isGranted);
      });
    api.collaborativeEditing.lock = thenLocked;
    await expect(createPivotCommands(api, Asc, () => {}, valueName).insert("Preise!$A$1:$D$4")).resolves.toBe(
      "done",
    );
    expect(calls).toEqual([["insert", "Preise!$A$1:$D$4", "Pivot2"]]);
    expect(api.collaborativeEditing.lock).toBe(thenLocked);
  });

  it("put fields in and out and leave the names of the values alone", () => {
    calls.length = 0;
    const commands = createPivotCommands(
      fakeApi(pivotTable([dataValue(2, "Umsatz gesamt", 9)])),
      Asc,
      () => {},
      valueName,
    );
    commands.toggleField(2, true);
    commands.toggleField(1, false);
    expect(calls).toEqual([
      ["addField", 2],
      ["removeField", 1],
    ]);
  });

  it("move a field to another area, a value with its place among the values", () => {
    calls.length = 0;
    const pivot = pivotTable();
    const commands = createPivotCommands(fakeApi(pivot), Asc, () => {}, valueName);
    const [filter, row, value] = readPivot(info(pivot), Asc)?.items ?? [];
    if (!filter || !row || !value) throw new Error("no items");
    commands.move(filter, "columns");
    commands.move(row, "values");
    commands.move(value, "rows");
    expect(calls).toEqual([
      ["toColumns", 0],
      ["toValues", 1],
      ["toRows", 2, 0],
    ]);
  });

  it("sum a value up another way, named after it", () => {
    calls.length = 0;
    const pivot = pivotTable();
    const commands = createPivotCommands(fakeApi(pivot), Asc, () => {}, valueName);
    const value = readPivot(info(pivot), Asc)?.items.at(-1);
    if (!value) throw new Error("no value");
    commands.setSummary(value, "average");
    commands.refresh();
    expect(calls).toEqual([["set", 0, "Mittelwert von Betrag", 1], ["refresh"]]);
  });

  it("name a value as English Excel does without the app's texts", () => {
    expect(ENGLISH_TEXTS.pivotValueName("count", "Customer")).toBe("Count of Customer");
  });
});
