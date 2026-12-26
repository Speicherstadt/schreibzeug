import { describe, expect, it } from "vitest";
import { type ChartClass, inheritChartFontSize } from "../src/chart-font-size";

/** common/Drawings/Format/ChartSpace.js applyLabelsFunction: the chart itself, a legend and the title. */
const sizesOf = (drawn?: number) => {
  const sizes: number[] = [];
  const CChartSpace: ChartClass = {
    prototype: {
      applyLabelsFunction(change, value) {
        for (const size of [10, 10, 18]) change(this, value, null, size);
      },
    },
  };
  inheritChartFontSize(CChartSpace);
  const chart = {
    ...CChartSpace.prototype,
    txPr: {
      content: { Content: [{ Pr: drawn === undefined ? {} : { DefaultRunPr: { FontSize: drawn } } }] },
    },
  };
  chart.applyLabelsFunction((_part, _value, _drawing, size) => sizes.push(size), true);
  return sizes;
};

describe("the parts of a chart without a font size of their own", () => {
  it("have the size of the chart, the title a fifth more", () => {
    expect(sizesOf(18)).toEqual([18, 18, 21]);
  });

  it("have the engine's where the chart has none either", () => {
    expect(sizesOf()).toEqual([10, 10, 18]);
  });
});
