/** Changes the text of one part of a chart; `size` counts where that part has no font size of its own. */
type ChangePart = (part: unknown, value: unknown, drawing: unknown, size: number) => void;

/** common/Drawings/Format/ChartSpace.js `CChartSpace`: its `txPr` holds the font size its parts take over. */
type Chart = {
  txPr?: { content: { Content: { Pr: { DefaultRunPr?: { FontSize?: number } } }[] } } | null;
};

export type ChartClass = {
  prototype: { applyLabelsFunction(this: Chart, change: ChangePart, value: unknown): void };
};

/** The font size the engine takes for a title without one (ChartSpace.js applyLabelsFunction). */
const TITLE = 18;

/**
 * FontSizeIn and FontSizeOut take 10 pt for the parts of a chart without a size of their own, and 18 pt for its
 * title (ChartSpace.js CheckIncDecFontSize), also where the chart gives them another one: “larger” made 11 pt
 * out of 18 pt. So they get the size they are drawn with (ChartFormat.js CDLbl getStyles).
 */
export const inheritChartFontSize = ({ prototype }: ChartClass): void => {
  const apply = prototype.applyLabelsFunction;
  prototype.applyLabelsFunction = function (change, value) {
    const drawn = this.txPr?.content.Content[0]?.Pr.DefaultRunPr?.FontSize;
    if (drawn === undefined) return apply.call(this, change, value);
    const title = Math.floor(drawn * 1.2);
    apply.call(this, (part, to, on, size) => change(part, to, on, size === TITLE ? title : drawn), value);
  };
};
