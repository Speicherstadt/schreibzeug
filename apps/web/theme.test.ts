import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sourceFiles } from "./i18n-check";

const src = join(import.meta.dirname, "src");
const styles = readFileSync(join(src, "styles.css"), "utf8");

const colours = (block = ""): Record<string, string> =>
  Object.fromEntries(
    [...block.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map(([, name, value]) => [name, value]),
  );

/** Die Tokens eines Blocks in styles.css; `:root` gilt auch im Dunkeln, soweit dort nichts anderes steht. */
const tokensOf = (selector: string) => colours(styles.split(`\n${selector} {`)[1]?.split("\n}")[0]);
const light = tokensOf(":root");
const dark = { ...light, ...tokensOf(':root[data-theme="dark"]') };

/** Relative Leuchtdichte und Kontrast nach WCAG 2.2, „relative luminance“ und „contrast ratio“. */
const luminance = (hex: string): number => {
  const [r = 0, g = 0, b = 0] = [1, 3, 5]
    .map((at) => Number.parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a = "", b = ""): number => {
  const [low = 0, high = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
};

it("measures contrast as WCAG does", () => {
  // Schwarz auf Weiß ist 21:1; #767676 gilt als das hellste Grau mit 4,5:1 auf Weiß.
  expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
  expect(contrast("#767676", "#ffffff")).toBeGreaterThanOrEqual(4.5);
  expect(contrast("#777777", "#ffffff")).toBeLessThan(4.5);
});

describe.each([
  ["light", light],
  ["dark", dark],
])("the colour for errors (%s)", (_, tokens) => {
  it.each(["background", "muted", "danger-muted"])("is readable as text on --%s", (surface) => {
    expect(contrast(tokens.danger, tokens[surface])).toBeGreaterThanOrEqual(4.5);
  });
});

describe.each([
  ["light", light],
  ["dark", dark],
])("the colour for warnings (%s)", (_, tokens) => {
  it.each(["background", "muted"])("is readable as text on --%s", (surface) => {
    expect(contrast(tokens.warning, tokens[surface])).toBeGreaterThanOrEqual(4.5);
  });

  it("stands out as a bar from its track (WCAG 1.4.11)", () => {
    expect(contrast(tokens.warning, tokens.muted)).toBeGreaterThanOrEqual(3);
  });
});

describe("the start page of the desktop app", () => {
  // Sie lädt styles.css nicht und führt die Werte deshalb noch einmal.
  const page = readFileSync(join(import.meta.dirname, "../desktop/src/start.css"), "utf8");
  const [, inLight, inDark] = page.split(":root {").map((block) => colours(block.split("}")[0]));

  it.each([
    ["light", inLight, light],
    ["dark", inDark, dark],
  ])("shows errors in the same readable colour (%s)", (_, own, tokens) => {
    expect(own?.danger).toBe(tokens.danger);
    expect(contrast(own?.danger, own?.background)).toBeGreaterThanOrEqual(4.5);
    expect(page).toMatch(/#error \{\s*color: var\(--danger\);/);
  });
});

it("no component sets a red or amber of its own instead of --danger or --warning", () => {
  const findings = sourceFiles(src).flatMap((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .flatMap((line, at) =>
        /-(?:red|amber)-\d/.test(line) ? [`${file.slice(src.length + 1)}:${at + 1} ${line.trim()}`] : [],
      ),
  );
  expect(findings).toEqual([]);
});
