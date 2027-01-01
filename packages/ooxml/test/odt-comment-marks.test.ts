import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { prepareOdt as prepareOdtComments } from "../src";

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

  it("leaves comments in a custom shape as they are", () => {
    const shape = `<draw:custom-shape>${paragraph(`${start("a")}Ein${end("a")}`)}</draw:custom-shape>`;
    expect(prepared(paragraph(shape + start("b")))).toBe(paragraph(shape + start("b") + end("b") + FLUSH));
  });

  it("adds the end to a named comment beside one that has its end", () => {
    expect(prepared(paragraph(`${start("a")}Ein${end("a")}${start("b")}wurf`))).toBe(
      paragraph(`${start("a")}${FLUSH}Ein${end("a")}${FLUSH}${start("b")}${end("b")}${FLUSH}wurf`),
    );
  });

  it("gives a reply without a name one of its own, not that of the comment it answers", () => {
    const xml = prepared(paragraph(`<office:annotation loext:parent-name="a">${TEXT}`));
    const name = /<office:annotation office:name="([^"]+)" loext:parent-name="a">/.exec(xml)?.[1];
    expect(name).toBeTruthy();
    expect(xml).toContain(end(name ?? ""));
  });

  it("keeps the quotes of a name and reads an attribute with > to its end", () => {
    const comment = `<office:annotation office:name='a"b' loext:x='c>d'>${TEXT}`;
    expect(prepared(paragraph(comment))).toBe(
      paragraph(`${comment}<office:annotation-end office:name='a"b'/>${FLUSH}`),
    );
  });

  // x2t gibt die Zeichenvorlage nur dem ersten Textstück eines Spans.
  it("starts the spans around a mark again behind it, with their styles", () => {
    const [bold, red] = ['<text:span text:style-name="Fett">', '<text:span text:style-name="Rot">'];
    expect(prepared(paragraph(`${bold}Ein ${red}Ent${start("a")}wurf</text:span></text:span>`))).toBe(
      paragraph(
        `${bold}Ein ${red}Ent${start("a")}${end("a")}</text:span></text:span>${bold}${red}wurf</text:span></text:span>`,
      ),
    );
  });

  it("starts only the spans within a link again", () => {
    const bold = '<text:span text:style-name="Fett">';
    const link = (inner: string) => `${bold}<text:a>${inner}</text:a></text:span>`;
    expect(prepared(paragraph(link(`Ein${start("a")}wurf`)))).toBe(
      paragraph(link(`Ein${start("a")}${end("a")}${FLUSH}wurf`)),
    );
  });

  it("ends the run behind an end that is written as two tags", () => {
    const twoTags = '<office:annotation-end office:name="a"></office:annotation-end>';
    expect(prepared(paragraph(`${start("a")}Ein${twoTags}wurf`))).toBe(
      paragraph(`${start("a")}${FLUSH}Ein${twoTags}${FLUSH}wurf`),
    );
  });

  // Gepackt wenige hundert KB: Solche Dateien hielten den Tab an und füllten den Speicher.
  it.each([
    ["millions of shapes", paragraph(point) + "<draw:g/>".repeat(14_000_000)],
    ["millions of comments", "<office:annotation></office:annotation>".repeat(3_200_000)],
    ["more marks than any text has", end("a").repeat(200_001)],
  ])("leaves a part with %s as it is, without delay", { timeout: 60_000 }, (_, xml) => {
    const odt = pack({ "content.xml": xml });
    const before = process.cpuUsage().user;
    const same = prepareOdtComments(odt) === odt;
    expect((process.cpuUsage().user - before) / 1000).toBeLessThan(5_000);
    expect(same).toBe(true);
  });

  it("leaves comments in the header as they are when the text is too long to look for its page styles", () => {
    const odt = pack({ "content.xml": "<text:p/>".repeat(4_000_000), "styles.xml": paragraph(point) });
    expect(prepareOdtComments(odt)).toBe(odt);
  });

  // Mit Marken in mehreren Abschnitten stürzt die Engine beim Tippen ab.
  it("leaves comments in headers as they are when the text may come back to a page style", () => {
    const style = (page: string) =>
      `<style:style style:name="${page}" style:family="paragraph" style:master-page-name="${page}"/>`;
    const text = (...names: string[]) =>
      names.map((name) => `<text:p text:style-name="${name}">Ein</text:p>`).join("");
    const styles = `<style:master-page style:name="Hoch"><style:header>${paragraph(start("a"))}</style:header></style:master-page><style:master-page style:name="Quer"/>`;
    const preparedStyles = (content: string) =>
      partOf(
        prepareOdtComments(
          pack({ "content.xml": style("Hoch") + style("Quer") + content, "styles.xml": styles }),
        ),
        "styles.xml",
      );
    expect(preparedStyles(text("Hoch", "Quer", "Hoch"))).toBe(styles);
    expect(preparedStyles(text("Hoch", "Hoch"))).toBe(
      styles.replace(start("a"), start("a") + end("a") + FLUSH),
    );
  });

  it("prepares comments in the text also when it comes back to a page style", () => {
    const styles = '<style:master-page style:name="Hoch"/><style:master-page style:name="Quer"/>';
    const content = ["Hoch", "Quer", "Hoch"]
      .map(
        (page, at) =>
          `<style:style style:name="${at}" style:family="paragraph" style:master-page-name="${page}"/><text:p text:style-name="${at}">Ein</text:p>`,
      )
      .join("");
    const odt = pack({ "content.xml": content + paragraph(start("a")), "styles.xml": styles });
    expect(partOf(prepareOdtComments(odt), "content.xml")).toBe(
      content + paragraph(start("a") + end("a") + FLUSH),
    );
  });

  it("leaves a long header part as it is", () => {
    const odt = pack({
      "content.xml": paragraph("Ein"),
      "styles.xml": paragraph(point) + "<text:p/>".repeat(4_000_000),
    });
    expect(prepareOdtComments(odt)).toBe(odt);
  });

  it("does not repeat spans with very long tags, and stays fast with many of them", () => {
    const spans = `<text:span text:style-name="${"a".repeat(1_000_000)}">`.repeat(8);
    const marks = 5_000;
    const odt = pack({
      "content.xml": paragraph(spans + end("a").repeat(marks) + "</text:span>".repeat(8)),
    });
    const before = process.cpuUsage().user;
    const xml = partOf(prepareOdtComments(odt), "content.xml");
    expect((process.cpuUsage().user - before) / 1000).toBeLessThan(2_000);
    expect(xml).toBe(paragraph(spans + (end("a") + FLUSH).repeat(marks) + "</text:span>".repeat(8)));
  });

  // Je Marke beginnen die Textstücke neu: Aus gepackt 40 KB wurden so 120 MB für den Konverter.
  it.each([50_000, 199_990])("does not blow up %i marks in nested spans", { timeout: 60_000 }, (marks) => {
    const spans = `<text:span text:style-name="${"a".repeat(28)}">`.repeat(8);
    const xml = paragraph(spans + end("a").repeat(marks) + "</text:span>".repeat(8));
    const odt = prepareOdtComments(pack({ "content.xml": xml }));
    expect(partOf(odt, "content.xml").length - xml.length).toBeLessThan(32 * 1024 * 1024);
  });

  it("leaves the format as the first part, not packed", () => {
    const odt = prepareOdtComments(pack({ "content.xml": paragraph(point) }));
    expect(strFromU8(odt.subarray(30, 77))).toBe("mimetypeapplication/vnd.oasis.opendocument.text");
  });

  it.each([
    ["no comments", paragraph("Ein")],
    ["an empty comment", paragraph('<office:annotation office:name="a"/>Ein')],
    ["what looks like a span in an instruction", paragraph(`<?x <text:span> ?>${end("a")}`)],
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
