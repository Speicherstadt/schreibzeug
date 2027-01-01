import { describe, expect, it } from "vitest";
import { calculateInPlace } from "../src/cell-arrays";
import type { CellFormula } from "../src/cell-engine-types";

describe("calculateInPlace", () => {
  /** A formula that fills three cells below each other, as `=SEQUENCE(3)`. */
  const spilling = () => {
    const state = { mark: 1 as number | null | undefined, rows: 3 };
    const formula: CellFormula = {
      aca: false,
      ca: false,
      getArrayFormulaRef: () => ({ r1: 0, c1: 1, r2: 2, c2: 1 }),
      getDynamicRef: () => ({}),
      getCm: () => state.mark,
      setCm: (mark) => {
        state.mark = mark;
      },
      value: { getDimensions: () => ({ row: state.rows, col: 1 }) },
    };
    return { state, formula, workbook: { getAllFormulas: () => [formula] } };
  };

  it("hides from the engine that the formula spills, only while it calculates", () => {
    const { state, workbook } = spilling();
    const seen: unknown[] = [];
    expect(calculateInPlace(workbook, () => seen.push(state.mark))).toBe(true);
    expect([...seen, state.mark]).toEqual([null, 1]);
  });

  it("says so if the formula needs more or fewer cells now", () => {
    const { state, workbook } = spilling();
    const calculate = () => {
      state.rows = 1;
    };
    expect(calculateInPlace(workbook, calculate)).toBe(false);
  });

  it("leaves a formula without room to spill to the engine", () => {
    const { state, formula, workbook } = spilling();
    Object.assign(formula, { aca: true, ca: true });
    const seen: unknown[] = [];
    calculateInPlace(workbook, () => seen.push(state.mark));
    expect(seen).toEqual([1]);
  });

  it("does not blame the change for a size that was off before", () => {
    const { state, workbook } = spilling();
    state.rows = 9;
    expect(calculateInPlace(workbook, () => {})).toBe(true);
  });

  it("marks the formula again when calculating fails", () => {
    const { state, workbook } = spilling();
    const calculate = () => {
      throw new Error("engine");
    };
    expect(() => calculateInPlace(workbook, calculate)).toThrow("engine");
    expect(state.mark).toBe(1);
  });
});
