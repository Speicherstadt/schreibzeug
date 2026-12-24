import { afterEach, describe, expect, it, vi } from "vitest";
import { createLockCells } from "../src/cell-lock";

/** Zwei Blätter, das zweite ist aktiv; auf eine Sperre antwortet der Test, `others` sind die fremden. */
const createApi = () => {
  const others: string[] = [];
  const asked: { sheet: number; bbox: object; answer: (isGranted: boolean) => void }[] = [];
  const names = ["Preise", "Notizen"];
  const state = { active: 1, canEdit: true };
  return {
    asked,
    others,
    state,
    api: {
      asc_getWorksheetsCount: () => names.length,
      asc_getWorksheetName: (index: number) => names[index] ?? "",
      asc_getActiveWorksheetIndex: () => state.active,
      canEdit: () => state.canEdit,
      wb: {
        getWorksheet: (sheet: number) => ({
          model: { getId: () => `Blatt ${sheet}`, getRange2: (range: string) => ({ bbox: { range } }) },
          collaborativeEditing: {
            getLockInfo: (_type: number, _subType: null, sheetId: string, bbox: object) => ({
              key: `${sheetId} ${(bbox as { range: string }).range}`,
            }),
            getLockIntersection: (lock: object, holder: number) =>
              holder === 3 && others.includes((lock as { key: string }).key) && lock,
          },
          _isLockedCells: (bbox: object, _type: null, answer: (isGranted: boolean) => void) => {
            asked.push({ sheet, bbox, answer });
          },
        }),
      },
    },
  };
};

afterEach(() => vi.useRealTimers());

describe("createLockCells", () => {
  it.each([
    [true, "Preise"],
    [false, null],
  ])("asks for the range on the named sheet and passes the answer on (%s)", async (isGranted, locked) => {
    const { api, asked } = createApi();
    const lock = createLockCells(api)("Preise", "A1:B2");
    expect(asked).toMatchObject([{ sheet: 0, bbox: { range: "A1:B2" } }]);
    asked[0]?.answer(isGranted);
    expect(await lock).toBe(locked);
  });

  it("names the sheet that was active when it asked", async () => {
    const { api, asked, state } = createApi();
    const lock = createLockCells(api)(undefined, "A1:A1");
    state.active = 0;
    asked[0]?.answer(true);
    expect(asked[0]?.sheet).toBe(1);
    expect(await lock).toBe("Notizen");
  });

  it("leaves an unknown sheet to the script", async () => {
    const { api, asked } = createApi();
    expect(await createLockCells(api)("Gibt es nicht", "A1:A1")).toBe("Gibt es nicht");
    expect(asked).toEqual([]);
  });

  it("asks for nothing when the tab may not edit any more; the script says so", async () => {
    const { api, asked, state } = createApi();
    state.canEdit = false;
    expect(await createLockCells(api)("Preise", "A1:A1")).toBe("Preise");
    expect(asked).toEqual([]);
  });

  it("does not trust a grant for cells someone else had first", async () => {
    const { api, asked, others } = createApi();
    const lock = createLockCells(api)("Preise", "A1:A1");
    others.push("Blatt 0 A1:A1");
    asked[0]?.answer(true);
    expect(await lock).toBeNull();
  });

  it("gets nothing when no answer comes", async () => {
    vi.useFakeTimers();
    const lock = createLockCells(createApi().api)("Preise", "A1:A1");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await lock).toBeNull();
  });
});
