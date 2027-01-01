import { describe, expect, it } from "vitest";
import type { CellEngineApi } from "../src/engine-types";
import { type HeldSearchApi, holdCommands } from "../src/held-commands";
import { afterLeavingCell } from "../src/open-cell";

describe("afterLeavingCell", () => {
  const setup = (isLeft: boolean) => {
    const calls: string[] = [];
    const waiting: Array<() => void> = [];
    const api = {
      asc_closeCellEditor: () => {
        calls.push("close");
        return isLeft;
      },
    } as unknown as CellEngineApi;
    const state = { isWaiting: true };
    holdCommands(
      api as unknown as HeldSearchApi,
      () => state.isWaiting,
      (run) => waiting.push(run),
    );
    const release = () => {
      state.isWaiting = false;
      calls.push("typed");
      for (const run of waiting) run();
    };
    return { api, calls, release };
  };

  it("first lets in what still waits, then takes over the open cell, then moves the cells", () => {
    const { api, calls, release } = setup(true);
    afterLeavingCell(api, () => calls.push("move"));
    expect(calls).toEqual([]);
    release();
    expect(calls).toEqual(["typed", "close", "move"]);
  });

  it("moves nothing while the cell stays open", () => {
    const { api, calls, release } = setup(false);
    release();
    afterLeavingCell(api, () => calls.push("move"));
    expect(calls).toEqual(["typed", "close"]);
  });
});
