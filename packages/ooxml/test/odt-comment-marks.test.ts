import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { prepareOdtComments } from "../src";

/** Wie x2t: Erst ein neues Textstück lässt es die Marken davor schreiben. */
const FLUSH = "<text:span></text:span>";
const TEXT = "<dc:creator>Anna</dc:creator><text:p>Stimmt das?</text:p></office:annotation>";
const start = (name: string) => `<office:annotation office:name="${name}" loext:resolved="false">${TEXT}`;
const end = (name: string) => `<office:annotation-end office:name="${name}"/>`;
const point = `<office:annotation loext:resolved="false">${TEXT}`;
const paragraph = (inner: string) => `<text:p>${inner}</text:p>`;

const pack = (parts: Record<string, string>) =>
  zipSync({
    mimetype: [strToU8("application/vnd.oasis.opendocument.text"), { level: 0 }],
    ...Object.fromEntries(Object.entries(parts).map(([name, xml]) => [name, strToU8(xml)])),
  });
const partOf = (odt: Uint8Array, name: string) => strFromU8(unzipSync(odt)[name] ?? new Uint8Array());
const prepared = (xml: string) => partOf(prepareOdtComments(pack({ "content.xml": xml })), "content.xml");

describe("prepareOdtComments", () => {
  it("ends the run of text at both marks", () => {
    expect(prepared(paragraph(`Ein ${start("a")}Ent${end("a")}wurf`))).toBe(
      paragraph(`Ein ${start("a")}${FLUSH}Ent${end("a")}${FLUSH}wurf`),
    );
  });

  it("gives comments without marked text an end, each its own", () => {
    const xml = prepared(paragraph(`Ein${point}wurf${point}`));
    const names = [...xml.matchAll(/<office:annotation office:name="([^"]+)"/g)].map(([, name = ""]) => name);
    expect(new Set(names).size).toBe(2);
    const whole = (name = "") =>
      `<office:annotation office:name="${name}" loext:resolved="false">${TEXT}${end(name)}${FLUSH}`;
    expect(xml).toBe(paragraph(`Ein${whole(names[0])}wurf${whole(names[1])}`));
  });

  it.each(["a", "Anna's"])("adds the end to a comment that has only the name %s", (name) => {
    expect(prepared(paragraph(`${start(name)}Ein`))).toBe(paragraph(`${start(name)}${end(name)}${FLUSH}Ein`));
  });

  // x2t führt die Namen für die ganze Datei; mit gleichen bekäme einer das Ende des anderen.
  it("names comments differently in the text and in the header", () => {
    const odt = prepareOdtComments(pack({ "content.xml": paragraph(point), "styles.xml": paragraph(point) }));
    const nameIn = (part: string) => /office:name="([^"]+)"/.exec(partOf(odt, part))?.[1];
    expect(nameIn("content.xml")).not.toBe(nameIn("styles.xml"));
  });

  it("prepares headers and footers as well", () => {
    const odt = pack({ "content.xml": paragraph("Ein"), "styles.xml": paragraph(start("a") + end("a")) });
    expect(partOf(prepareOdtComments(odt), "styles.xml")).toBe(
      paragraph(start("a") + FLUSH + end("a") + FLUSH),
    );
    expect(partOf(prepareOdtComments(odt), "content.xml")).toBe(paragraph("Ein"));
  });

  // Mit Marken im Textfeld stürzt die Engine beim Tippen daneben ab.
  it("leaves comments in frames and shapes as they are, and prepares those around them", () => {
    const frame = `<draw:frame><draw:text-box>${paragraph(`${start("a")}Ein${end("a")}${point}`)}</draw:text-box></draw:frame>`;
    const line = "<draw:line/>";
    expect(prepared(paragraph(`${frame}${line}${start("b")}Zwei${end("b")}`))).toBe(
      paragraph(`${frame}${line}${start("b")}${FLUSH}Zwei${end("b")}${FLUSH}`),
    );
  });

  it("leaves the format as the first part, not packed", () => {
    const odt = prepareOdtComments(pack({ "content.xml": paragraph(point) }));
    expect(strFromU8(odt.subarray(30, 77))).toBe("mimetypeapplication/vnd.oasis.opendocument.text");
  });

  it.each([
    ["no comments", paragraph("Ein")],
    ["an empty comment", paragraph('<office:annotation office:name="a"/>Ein')],
    ["what looks like a comment in CDATA", paragraph(`<![CDATA[${point}]]>`)],
  ])("returns the same bytes with %s", (_, xml) => {
    const odt = pack({ "content.xml": xml });
    expect(prepareOdtComments(odt)).toBe(odt);
  });

  it("returns what is not an .odt as it is", () => {
    const broken = new Uint8Array([1, 2, 3]);
    expect(prepareOdtComments(broken)).toBe(broken);
  });

  // Läuft beim Öffnen im Hauptthread, auch für Dateien von Fremden: Das Achtfache dauert linear achtmal so lang.
  it.each([
    ["comments", paragraph(point)],
    ["starts without an end", '<office:annotation office:name="a" '],
    ["open attributes", '<office:annotation a="'],
  ])("takes linear time for many %s", { timeout: 60_000 }, (_, xml) => {
    const fastest = (n: number) => {
      const odt = pack({ "content.xml": xml.repeat(n) });
      return Math.min(
        ...Array.from({ length: 3 }, () => {
          const before = process.cpuUsage().user;
          prepareOdtComments(odt);
          return (process.cpuUsage().user - before) / 1000;
        }),
      );
    };
    fastest(2_000);
    expect(fastest(16_000) / Math.max(fastest(2_000), 1)).toBeLessThan(30);
  });
});
