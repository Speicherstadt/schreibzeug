import { PDFXRefStreamParser } from "pdf-lib";
import { describe, expect, it, vi } from "vitest";
import { addInkSignature, readIdentity, shownPages, signPdf } from "../src";
import { addTextPages, loadReportFont, stampTextPages } from "../src/report";
import { makeP12 } from "./identity";

/* Ein Querverweis-Stream nennt, wie viele Einträge er hat (ISO 32000-1, 7.5.8.2); gelesen werden nur die, die da sind. */

const ascii = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));
const OBJECTS = [
  "<< /Type /Catalog /Pages 2 0 R >>",
  "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] >>",
];

const W = "/W [1 2 1]";
/**
 * Ein PDF mit Querverweis-Stream für seine vier Objekte, der `named` nennt (/Size oder /Index). `more`: so viele weitere
 * ohne Daten davor.
 */
const pdfNaming = (named: string, more: string[] = [], w = W, data?: string): Uint8Array => {
  const empty = more.map(
    (entries) => `<< /Type /XRef ${entries} /Root 1 0 R /Length 0 >>\nstream\n\nendstream`,
  );
  const bodies = [...OBJECTS, ...empty].map(
    (body, at) => `${at < 3 ? at + 1 : at + 2} 0 obj\n${body}\nendobj\n`,
  );
  const offsets = OBJECTS.map((_, at) => 9 + bodies.slice(0, at).join("").length);
  const xref = 9 + bodies.join("").length;
  const rows = [[0, 0, 0, 0], ...[...offsets, xref].map((at) => [1, at >> 8, at & 255, 0])].flat();
  const held = data ?? String.fromCharCode(...rows);
  const head = `4 0 obj\n<< /Type /XRef ${w} ${named} /Root 1 0 R /Length ${held.length} >>\nstream\n`;
  return ascii(`%PDF-1.7\n${bodies.join("")}${head}${held}\nendstream\nendobj\nstartxref\n${xref}\n%%EOF\n`);
};

const line = [
  { x: 0, y: 0 },
  { x: 1, y: 1 },
];
const draw = (pdf: Uint8Array) =>
  addInkSignature(pdf, [{ page: 0, x: 0.1, y: 0.1, width: 0.3, height: 0.1 }], {
    strokes: [line],
    author: "Anna Berger",
    date: new Date("2027-01-02T10:00:00Z"),
  });
const A4 = { ok: true, value: [{ width: 595, height: 842, rotation: 0 }] };

// load.ts setzt an dieser Stelle in pdf-lib an. Heißt sie nach einem Update anders, soll es hier auffallen.
it("gives pdf-lib no entries of a cross-reference stream to make objects for", async () => {
  const parse = vi.spyOn(PDFXRefStreamParser.prototype, "parseIntoContext");
  expect(await shownPages(pdfNaming("/Size 5"))).toEqual(A4);
  expect(parse.mock.results).toEqual([{ type: "return", value: [] }]);
  parse.mockRestore();
});

describe("a PDF whose cross-reference stream names more objects than it holds", () => {
  it.each(["/Size 5", "/Size 6", "/Size 5000", "/Size 900000 /Index [0 5]"])(
    "is read and changed with %s",
    async (named) => {
      const pdf = pdfNaming(named);
      expect(await shownPages(pdf)).toEqual(A4);
      expect(await draw(pdf)).toEqual({ ok: true, value: expect.anything() });
    },
  );

  it.each<[string, string[]?]>([
    ["/Size 1000000"],
    ["/Size 3000000"],
    ["/Size 5 /Index [0 1000000]"],
    ["/Size 5 /Index [0 5 1000 3000000]"],
    ["/Size 5 /Index [0 1000000 0 -1000000]"],
    ["/Size 5", ["/W [0 0 0] /Size 5 /Index [0 1000000]"]],
    ["/Size 5", ["/W [0.0001 0 0] /Size 1000000"]],
    ["/Size 5", Array<string>(400).fill("/W [1 2 1] /Size 9000")],
  ])("is refused with %s, before an object is made for each (%#)", async (named, more) => {
    const pdf = pdfNaming(named, more);
    const started = performance.now();
    const refused = { ok: false, code: "too_many_objects" };
    expect(await shownPages(pdf)).toMatchObject(refused);
    expect(await draw(pdf)).toMatchObject(refused);
    // Sonst waren es mehrere Sekunden.
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});

it("refuses a PDF with more entries in all than any PDF needs, even if it holds them", async () => {
  const count = 2_000_001;
  const entries = `/W [1 0 0] /Size 5 /Index [0 ${count}] /Root 1 0 R /Length ${count}`;
  const held = `<< /Type /XRef ${entries} >>\nstream\n${"\0".repeat(count)}\nendstream`;
  const pdf = ascii(
    `%PDF-1.7\n${[...OBJECTS, held].map((body, at) => `${at + 1} 0 obj\n${body}\nendobj\n`).join("")}`,
  );
  expect(await shownPages(pdf)).toMatchObject({ ok: false, code: "too_many_objects" });
});

describe("a PDF whose cross-reference stream is damaged", () => {
  it.each([
    "/Size /a",
    "/Size 5 /Index 7",
    "/Size 20000 /Filter /FlateDecode",
    "/Size 20000 /Filter /Unknown",
  ])("is still read with %s, but not changed", async (named) => {
    const pdf = pdfNaming(named);
    expect(await shownPages(pdf)).toEqual(A4);
    expect(await draw(pdf)).toMatchObject({ ok: false, code: "xref_mismatch" });
  });

  it.each(["", "/Size 5 /Index [/a /b]"])("is still read with „%s“", async (named) => {
    expect(await shownPages(pdfNaming(named))).toEqual(A4);
  });

  it.each([
    ["/Size 20000", ""],
    ["/Size 20000", "/W [/a 2 1]"],
    ["/Index [0 3000000]", W],
  ])("is refused with %s %s", async (named, w) => {
    const refused = { ok: false, code: "too_many_objects" };
    expect(await shownPages(pdfNaming(named, [], w))).toMatchObject(refused);
    expect(await draw(pdfNaming(named, [], w))).toMatchObject(refused);
  });
});

describe("a PDF whose cross-reference stream names very wide fields (Table 17, /W)", () => {
  it.each(["/W [300000000 2 1]", "/W [1 300000000 1]", "/W [1 2 300000000]"])(
    "is read, and refused for every change, at once with %s",
    { timeout: 60_000 },
    async (w) => {
      const identity = await readIdentity(makeP12("Anna Berger", "geheim"), "geheim");
      if (!identity.ok) throw new Error(identity.error);
      const pdf = pdfNaming("/Size 5", [], w);
      const font = loadReportFont();
      const stamp = { font, author: "Schreibzeug", date: new Date("2027-01-02T10:00:00Z") };
      const details = { reason: "", location: "", date: stamp.date };
      const started = performance.now();
      expect(await shownPages(pdf)).toEqual(A4);
      const changed = [
        await draw(pdf),
        await addTextPages(pdf, [[]], font),
        await stampTextPages(pdf, 0, [{ lines: [] }], stamp),
        await signPdf(pdf, identity.value, details),
      ];
      expect(changed).toEqual(Array(4).fill(expect.objectContaining({ ok: false, code: "xref_mismatch" })));
      // Sonst waren es mehrere Sekunden.
      expect(performance.now() - started).toBeLessThan(1_000);
    },
  );

  it("is refused at once when its widths cancel each other out", async () => {
    const width = 500_000;
    const pdf = pdfNaming("/Size 2000", [], `/W [${width} -${width} 0]`, "\0".repeat(width));
    const started = performance.now();
    expect(await draw(pdf)).toMatchObject({ ok: false, code: "xref_mismatch" });
    expect(performance.now() - started).toBeLessThan(1_000);
  });
});
