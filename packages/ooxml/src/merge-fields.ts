import { strFromU8, strToU8, zipSync } from "fflate";
import { closedMatches } from "./closed-matches";
import { boundedUnzip } from "./unzip";
import { escapeXml } from "./zip";

/*
 * Merge fields as Word writes them are complex fields (ECMA-376 Part 1, 17.16.18): runs with
 * <w:fldChar w:fldCharType="begin"/>, the instruction " MERGEFIELD Name \* MERGEFORMAT " in
 * <w:instrText>, "separate", the shown result, "end". The engine merges only simple fields
 * (<w:fldSimple w:instr="MERGEFIELD Name">, 17.16.19), which it reads into its ParaField and writes
 * itself (word/Editor/Document.js Register_Field → m_oMailMergeFields); a complex MERGEFIELD stays
 * «Name» in every letter. So a document's complex merge fields become simple ones with the same
 * instruction and result before it opens; Word reads both alike.
 */

type Run = { xml: string; start: number; end: number };

/** Jeder Lauf bis zu seinem Ende; in ihm beginnt kein weiterer, auch wenn einer in einem Textfeld darin steht. */
const runsOf = (xml: string): Run[] =>
  closedMatches(xml, /<w:r\b[^<>]*>[\s\S]*?(<\/w:r>|$)/g).map(({ 0: run, index }) => ({
    xml: run,
    start: index,
    end: index + run.length,
  }));

const marks = (run: Run, type: "begin" | "separate" | "end"): boolean =>
  (run.xml.match(/<w:fldChar\b[^<>]*\/>/g) ?? []).some((tag) => tag.includes(`w:fldCharType="${type}"`));

type Field = { begin: Run; between: Run[]; end: Run };

type Scan = { fields: Field[]; open?: Omit<Field, "end"> };

/** Die Felder vom "begin" bis zum nächsten "end" in einem späteren Lauf; ohne das ist es keins. */
const complexFields = (runs: Run[]): Field[] =>
  runs.reduce<Scan>(
    ({ fields, open }, run) => {
      if (!open) return marks(run, "begin") ? { fields, open: { begin: run, between: [] } } : { fields };
      if (marks(run, "end")) {
        fields.push({ ...open, end: run });
        return { fields };
      }
      // Auch ein "begin": In einem offenen Feld steht es in `between`.
      open.between.push(run);
      return { fields, open };
    },
    { fields: [] },
  ).fields;

/** A complex MERGEFIELD as a simple field; anything else (nested, across paragraphs) stays as it is. */
const simplified = (xml: string, { begin, between, end }: Field): string => {
  const whole = xml.slice(begin.start, end.end);
  if (/<\/w:p>|w:fldCharType="begin"/.test(xml.slice(begin.end, end.start))) return whole;
  const separate = between.find((run) => marks(run, "separate"));
  const instructionPart = xml.slice(begin.end, separate?.start ?? end.start);
  const result = separate ? xml.slice(separate.end, end.start) : "";
  const instruction = closedMatches(instructionPart, /<w:instrText\b[^<>]*>([\s\S]*?)(<\/w:instrText>|$)/g)
    .map((match) => match[1] ?? "")
    .join("");
  if (!/^\s*MERGEFIELD\s/i.test(instruction)) return whole;
  const instr = instruction
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
  return `<w:fldSimple w:instr="${escapeXml(instr)}">${result}</w:fldSimple>`;
};

/** The complex MERGEFIELDs of one part as simple fields. */
export const simplifyMergeFieldsIn = (xml: string): string => {
  const fields = complexFields(runsOf(xml));
  const pieces = fields.map(
    (field, index) => xml.slice(fields[index - 1]?.end.end ?? 0, field.begin.start) + simplified(xml, field),
  );
  return pieces.join("") + xml.slice(fields.at(-1)?.end.end ?? 0);
};

const PARTS = /^word\/(?:document|header\d*|footer\d*)\.xml$/;

/** The .docx with its complex merge fields made simple; the same bytes when it has none. */
export const simplifyMergeFields = (docx: Uint8Array): Uint8Array => {
  let files: Record<string, Uint8Array>;
  try {
    files = boundedUnzip(docx);
  } catch {
    return docx;
  }
  let changed = false;
  for (const [path, bytes] of Object.entries(files)) {
    if (!PARTS.test(path)) continue;
    const xml = strFromU8(bytes);
    if (!xml.includes("MERGEFIELD")) continue;
    const simplified = simplifyMergeFieldsIn(xml);
    if (simplified !== xml) {
      files[path] = strToU8(simplified);
      changed = true;
    }
  }
  return changed ? zipSync(files) : docx;
};
