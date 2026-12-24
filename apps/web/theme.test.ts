import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { sourceFiles } from "./i18n-check";

const src = join(import.meta.dirname, "src");
const styles = readFileSync(join(src, "styles.css"), "utf8");

/** Die Tokens eines Blocks in styles.css; `:root` gilt auch im Dunkeln, soweit dort nichts anderes steht. */
const tokensOf = (selector: string): Record<string, string> => {
  const block = styles.split(`\n${selector} {`)[1]?.split("\n}")[0] ?? "";
  return Object.fromEntries(
    [...block.matchAll(/--([\w-]+): (#[0-9a-f]{6});/g)].map(([, name, value]) => [name, value]),
  );
};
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

it.each([
  ["light", light],
  ["dark", dark],
])("the border of a field stands out from the page (%s, WCAG 1.4.11)", (_, tokens) => {
  expect(contrast(tokens.input, tokens.background)).toBeGreaterThanOrEqual(3);
  expect(contrast(tokens.input, tokens.muted)).toBeGreaterThanOrEqual(3);
});

/** Die rohen Textfelder und Auswahllisten in einem Quelltext, ohne Checkbox, Radio und Dateiauswahl. */
const rawFields = (source: string): string[] =>
  [...source.matchAll(/<(?:input|textarea|select)\s[\s\S]*?\/?>\n/g)]
    .map(([tag]) => tag)
    .filter((tag) => !/type="(?:checkbox|radio|file)"/.test(tag));

it.each([
  [
    "on lines of its own",
    "<input\n  value={name}\n  onChange={(event) => setName(event.target.value)}\n/>\n",
  ],
  [
    "as the last thing in a file",
    'export const Field = (props: Props) => <input className="h-9" {...props} />;\n',
  ],
  ["returned", "const Field = () => {\n  return <input value={name} />;\n};\n"],
  [
    "in a condition before a checkbox",
    '{open && <input value={name} />}\n<input type="checkbox" checked={on} />\n',
  ],
])("a raw field is found: %s", (_, source) => {
  expect(rawFields(source)).toHaveLength(1);
});

it("every field is an Input, Textarea or Select of ui/, except the file name in the editor", () => {
  const findings = sourceFiles(src)
    .map((file) => file.slice(src.length + 1))
    .filter((file) => !file.startsWith("ui/") && file !== "editor/file-title.tsx")
    .flatMap((file) =>
      rawFields(readFileSync(join(src, file), "utf8")).map(
        (tag) => `${file}: ${tag.replace(/\s+/g, " ").slice(0, 60)}`,
      ),
    );
  expect(findings).toEqual([]);
});

it("no component sets a red of its own instead of --danger", () => {
  const findings = sourceFiles(src).flatMap((file) =>
    readFileSync(file, "utf8")
      .split("\n")
      .flatMap((line, at) =>
        /-red-\d/.test(line) ? [`${file.slice(src.length + 1)}:${at + 1} ${line.trim()}`] : [],
      ),
  );
  expect(findings).toEqual([]);
});
