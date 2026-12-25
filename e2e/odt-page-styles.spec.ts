import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  collectErrors,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  upload,
} from "./app";

const area = (kind: string, text: string) =>
  text && `<style:${kind}><text:p>${text}</text:p></style:${kind}>`;
const pageStyle = (name: string, layout: string, areas: Record<string, string>, next = "") =>
  `<style:master-page style:name="${name}" style:page-layout-name="${layout}"${next && ` style:next-style-name="${next}"`}>${Object.entries(
    areas,
  )
    .map(([kind, text]) => area(kind, text))
    .join("")}</style:master-page>`;
/** Eine Absatzvorlage: Mit `In…` beginnt eine Seite mit dieser Seitenvorlage. */
const paragraphStyle = (name: string) =>
  `<style:style style:name="In${name}" style:family="paragraph" style:master-page-name="${name}"/>`;
/** Ein fester Seitenumbruch, wie LibreOffice ihn schreibt; die Seitenvorlage ergibt sich daraus. */
const BREAK =
  '<style:style style:name="Umbruch" style:family="paragraph"><style:paragraph-properties fo:break-before="page"/></style:style>';
const paragraph = (style: string, text: string) => `<text:p text:style-name="${style}">${text}</text:p>`;

/** angebot.odt mit diesen Seitenvorlagen und Absätzen; das Seitenformat `Zwei` ist `Mpm1` mit linkem Rand `margin` und `columns`. */
const odtWith = (pages: string, paragraphStyles: string, body: string, margin = "4cm", columns = "") => {
  const parts = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/angebot.odt")));
  const text = (part: string) => strFromU8(parts[part] ?? new Uint8Array());
  const layout =
    /<style:page-layout style:name="Mpm1">[\s\S]*?<\/style:page-layout>/.exec(text("styles.xml"))?.[0] ?? "";
  const second = layout
    .replace('"Mpm1"', '"Zwei"')
    .replace(/fo:margin-left="[^"]*"/, `fo:margin-left="${margin}"`)
    .replace(/<style:page-layout-properties[^>]*>/, (properties) => properties + columns);
  const styles = text("styles.xml")
    .replace(layout, layout + second)
    .replace("</office:master-styles>", `${pages}</office:master-styles>`);
  const content = text("content.xml")
    .replace("</office:automatic-styles>", `${paragraphStyles}</office:automatic-styles>`)
    .replace(/(<\/text:sequence-decls>)[\s\S]*<\/office:text>/, `$1${body}</office:text>`);
  return zipSync({
    ...parts,
    mimetype: [parts.mimetype ?? new Uint8Array(), { level: 0 }],
    "styles.xml": strToU8(styles),
    "content.xml": strToU8(content),
  });
};

/**
 * Zwei Abschnitte, jeder mit eigener Seitenvorlage; `margin` ist der Rand der zweiten, leer: dasselbe
 * Seitenformat wie die erste, so schreibt es auch LibreOffice.
 */
const twoSections = (margin: string, footers: [string, string]) =>
  odtWith(
    pageStyle("A", "Mpm1", { header: "Kopf eins", footer: footers[0] }) +
      pageStyle("B", margin ? "Zwei" : "Mpm1", { header: "Kopf zwei", footer: footers[1] }),
    paragraphStyle("A") + paragraphStyle("B"),
    paragraph("InA", "Erster Abschnitt") + paragraph("InB", "Zweiter Abschnitt"),
    margin,
  );

/** Öffnet die Datei, tippt und speichert, so oft wie `rounds`; ergibt den Text der Seitenvorlagen danach. */
const pageTextsAfter = async (page: Page, testInfo: TestInfo, odt: Uint8Array, rounds = 1) => {
  const errors = collectErrors(page);
  const file = testInfo.outputPath("abschnitte.odt");
  writeFileSync(file, odt);
  await openOwnFolder(page, testInfo);
  await upload(page, file, "abschnitte.odt");
  await openDocument(page, "abschnitte.odt", errors);
  const fileId = openFileId(page);
  for (const round of Array(rounds).keys()) {
    if (round > 0) {
      await page.reload();
      await expectEditorReady(page, errors);
    }
    await page.getByTestId("engine-frame").click({ position: { x: 640, y: 400 } });
    await page.keyboard.type("x");
    await save(page);
  }
  const styles = strFromU8(unzipSync(await storedDocx(page, fileId))["styles.xml"] ?? new Uint8Array());
  return styles.replace(/<[^>]*>/g, "|");
};

for (const [name, margin, footers, expected] of [
  ["the same page format", "", ["", ""], ["Kopf eins", "Kopf zwei"]],
  [
    "a header and a footer",
    "4cm",
    ["Fuss eins", "Fuss zwei"],
    ["Kopf eins", "Fuss eins", "Kopf zwei", "Fuss zwei"],
  ],
  // Gegenprobe: So bleiben beide.
  ["only headers and different page formats", "4cm", ["", ""], ["Kopf eins", "Kopf zwei"]],
] as [string, string, [string, string], string[]][])
  test(`an .odt keeps the headers and footers of two sections with ${name}`, async ({ page }, testInfo) => {
    const texts = await pageTextsAfter(page, testInfo, twoSections(margin, footers));
    for (const text of expected) expect.soft(texts).toContain(text);
  });

// So sieht ein gewöhnlicher Brief oder Bericht aus LibreOffice aus.
test("an .odt with one page style keeps its header and footer across a page break", async ({
  page,
}, testInfo) => {
  const odt = odtWith(
    pageStyle("A", "Mpm1", { header: "Kopf", footer: "Fuss" }),
    paragraphStyle("A") + BREAK,
    paragraph("InA", "Erste Seite") + paragraph("Umbruch", "Zweite Seite"),
  );
  const texts = await pageTextsAfter(page, testInfo, odt);
  for (const text of ["|Kopf|", "|Fuss|"]) expect.soft(texts).toContain(text);
});

// Kehrt der Text zur ersten Seitenvorlage zurück, steht ihre Kopfzeile in zwei Abschnitten. Mit einem Kommentar darin
// stürzt die Engine beim Tippen ab, wenn die Abschnitte getrennt ankommen.
test("an .odt with a comment in the header of a page style used twice can be edited", async ({
  page,
}, testInfo) => {
  const comment =
    '<office:annotation office:name="k"><dc:creator>Ada</dc:creator><text:p>Kommentar</text:p></office:annotation>';
  const odt = odtWith(
    pageStyle("A", "Mpm1", { header: `${comment}Kopf<office:annotation-end office:name="k"/> eins` }) +
      pageStyle("B", "Mpm1", { header: "Kopf zwei" }),
    paragraphStyle("A") + paragraphStyle("B"),
    paragraph("InA", "Eins") + paragraph("InB", "Zwei") + paragraph("InA", "Drei"),
  );
  expect(await pageTextsAfter(page, testInfo, odt)).toContain("Kopf");
});

// Eine andere Spaltenzahl schreibt x2t sonst als Bereich im Text, und die Kopfzeile fehlt.
test("an .odt keeps the header of a page style with columns behind a different first page", async ({
  page,
}, testInfo) => {
  const first = {
    header: "Kopf",
    "header-first": "Kopf erste",
    footer: "Fuss",
    "footer-first": "Fuss erste",
  };
  const columns = { header: "Kopf Spalten", footer: "Fuss Spalten" };
  const odt = odtWith(
    pageStyle("A", "Mpm1", first) + pageStyle("B", "Zwei", columns),
    paragraphStyle("A") + paragraphStyle("B"),
    paragraph("InA", "Eins") + paragraph("InB", "Zwei") + paragraph("InA", "Drei"),
    "4cm",
    '<style:columns fo:column-count="2" fo:column-gap="1cm"/>',
  );
  const texts = await pageTextsAfter(page, testInfo, odt, 2);
  for (const text of [...Object.values(first), ...Object.values(columns)])
    expect.soft(texts).toContain(`|${text}|`);
});

test("an .odt keeps the header of its title page and those of left pages when saved twice", async ({
  page,
}, testInfo) => {
  const title = { header: "Titelkopf", footer: "Titelfuss" };
  const following = {
    header: "Kopf rechts",
    "header-left": "Kopf links",
    footer: "Fuss rechts",
    "footer-left": "Fuss links",
  };
  const odt = odtWith(
    pageStyle("Titel", "Mpm1", title, "Folge") + pageStyle("Folge", "Zwei", following),
    paragraphStyle("Titel") + paragraphStyle("Folge") + BREAK,
    paragraph("InTitel", "Titel") + paragraph("InFolge", "Seite zwei") + paragraph("Umbruch", "Seite drei"),
  );
  const texts = await pageTextsAfter(page, testInfo, odt, 2);
  for (const text of [...Object.values(title), ...Object.values(following)])
    expect.soft(texts).toContain(text);
});
