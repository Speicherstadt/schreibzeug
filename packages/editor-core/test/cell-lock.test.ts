import { afterEach, describe, expect, it, vi } from "vitest";
import { createLockCells } from "../src/cell-lock";

/** Zwei Blätter, das zweite ist aktiv; auf eine Sperre antwortet der Test. */
const createApi = ({ isWaiting = false } = {}) => {
  const asked: { sheet: number; bbox: object; answer: (isGranted: boolean) => void }[] = [];
  const names = ["Preise", "Notizen"];
  return {
    asked,
    api: {
      asc_getWorksheetsCount: () => names.length,
      asc_getWorksheetName: (index: number) => names[index] ?? "",
      asc_getActiveWorksheetIndex: () => 1,
      wb: {
        getWorksheet: (sheet: number) => ({
          model: { getRange2: (range: string) => ({ bbox: { range } }) },
          collaborativeEditing: { getGlobalLock: () => isWaiting },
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
  it.each([true, false])(
    "asks for the range on the named sheet and passes the answer on (%s)",
    async (isGranted) => {
      const { api, asked } = createApi();
      const lock = createLockCells(api)("Preise", "A1:B2");
      expect(asked).toMatchObject([{ sheet: 0, bbox: { range: "A1:B2" } }]);
      asked[0]?.answer(isGranted);
      expect(await lock).toBe(isGranted);
    },
  );

  it("takes the active sheet without a name, and leaves an unknown one to the script", async () => {
    const { api, asked } = createApi();
    const lock = createLockCells(api)(undefined, "A1:A1");
    expect(asked[0]?.sheet).toBe(1);
    asked[0]?.answer(true);
    expect(await lock).toBe(true);
    expect(await createLockCells(api)("Gibt es nicht", "A1:A1")).toBe(true);
    expect(asked).toHaveLength(1);
  });

  it("gets nothing while the engine waits for another lock, or when no answer comes", async () => {
    const busy = createApi({ isWaiting: true });
    expect(await createLockCells(busy.api)("Preise", "A1:A1")).toBe(false);
    expect(busy.asked).toEqual([]);
    vi.useFakeTimers();
    const lock = createLockCells(createApi().api)("Preise", "A1:A1");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await lock).toBe(false);
  });
});
