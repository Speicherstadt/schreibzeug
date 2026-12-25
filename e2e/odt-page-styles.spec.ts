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
const pageTextsAfter = async (page: Page, testInfo: TestInfo, odt: Uint8Array, rounds = 1) =>
  (await stylesAfter(page, testInfo, odt, rounds)).replace(/<[^>]*>/g, "|");

/** Wie `pageTextsAfter`, aber die ganze `styles.xml`; `look` sieht nach jedem Öffnen nach. */
const stylesAfter = async (
  page: Page,
  testInfo: TestInfo,
  odt: Uint8Array,
  rounds: number,
  look = async () => {},
) => {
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
    await look();
    await page.getByTestId("engine-frame").click({ position: { x: 640, y: 400 } });
    await page.keyboard.type("x");
    await save(page);
  }
  return strFromU8(unzipSync(await storedDocx(page, fileId))["styles.xml"] ?? new Uint8Array());
};

/** Die Texte der Kopf- und Fußzeile auf den ersten beiden Seiten, wie der Editor sie zeigt. */
const shownAreas = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  return frame?.evaluate(() => {
    type Area = { Content: { GetText: () => string } } | null;
    const { editor } = window as unknown as {
      editor: {
        WordControl: {
          m_oLogicDocument: { HdrFtr: { Pages: Record<number, { Header: Area; Footer: Area }> } };
        };
      };
    };
    const pages = editor.WordControl.m_oLogicDocument.HdrFtr.Pages;
    return [pages[0], pages[1]].map((it) =>
      [it?.Header, it?.Footer].map((shown) => shown?.Content.GetText().trim() ?? ""),
    );
  });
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

/** Eine Titelseite, deren Text ohne festen Umbruch weiterläuft; die Marke schreibt LibreOffice, wo die Seite endete. */
const runningTitle = (title: Record<string, string>, following: Record<string, string>) =>
  odtWith(
    pageStyle("Titel", "Mpm1", title, "Folge") + pageStyle("Folge", "Mpm1", following),
    paragraphStyle("Titel"),
    paragraph("InTitel", "Titel") +
      Array.from({ length: 80 }, (_, at) =>
        paragraph("Standard", `Zeile ${at}${at === 45 ? "<text:soft-page-break/> geht weiter" : ""}`),
      ).join(""),
  );

for (const [name, title, following] of [
  [
    "its own header and footer",
    { header: "Titelkopf", footer: "Titelfuss" },
    { header: "Folgekopf", footer: "Folgefuss" },
  ],
  ["no header and footer", {}, { header: "Folgekopf", footer: "Folgefuss" }],
  ["a header and footer that end with it", { header: "Titelkopf", footer: "Titelfuss" }, {}],
] as [string, Record<string, string>, Record<string, string>][])
  test(`an .odt keeps a title page with ${name} when its text runs on`, async ({ page }, testInfo) => {
    const expected = [title, following].map(({ header = "", footer = "" }) => [header, footer]);
    const look = () => expect.poll(() => shownAreas(page)).toEqual(expected);
    const styles = await stylesAfter(page, testInfo, runningTitle(title, following), 2, look);
    await page.reload();
    await expectEditorReady(page, collectErrors(page));
    await look();
    for (const text of [...Object.values(title), ...Object.values(following)])
      expect.soft(styles).toContain(`>${text}<`);
  });

test("an .odt keeps the header and footer behind a page break when the page style Standard has none", async ({
  page,
}, testInfo) => {
  const odt = odtWith(
    pageStyle("A", "Mpm1", { header: "Kopf", footer: "Fuss" }),
    // Erst mit der Vorlage darüber, wie LibreOffice sie schreibt, geht x2t zu „Standard“ über.
    paragraphStyle("A") +
      BREAK.replace('family="paragraph"', 'family="paragraph" style:parent-style-name="Standard"'),
    paragraph("InA", "Eins") + paragraph("Umbruch", "Zwei") + paragraph("Standard", "Drei"),
  );
  const look = () =>
    expect
      .poll(() => shownAreas(page))
      .toEqual([
        ["Kopf", "Fuss"],
        ["Kopf", "Fuss"],
      ]);
  await stylesAfter(page, testInfo, odt, 2, look);
  await page.reload();
  await expectEditorReady(page, collectErrors(page));
  await look();
});

test("an .odt keeps a page style without a header and footer behind one that has them", async ({
  page,
}, testInfo) => {
  const odt = odtWith(
    pageStyle("A", "Mpm1", { header: "Kopf", footer: "Fuss" }) +
      '<style:master-page style:name="B" style:page-layout-name="Ohne"/>',
    paragraphStyle("A") + paragraphStyle("B"),
    paragraph("InA", "Eins") + paragraph("InB", "Zwei") + paragraph("InA", "Drei"),
  );
  const parts = unzipSync(odt);
  // Ein Seitenformat ohne Platz für Kopf- und Fußzeile, wie LibreOffice es dann schreibt.
  const layout =
    '<style:page-layout style:name="Ohne"><style:page-layout-properties fo:page-width="21cm" fo:page-height="29.7cm" fo:margin-top="3cm" fo:margin-bottom="3cm" fo:margin-left="2cm" fo:margin-right="2cm"/></style:page-layout>';
  const withLayout = strFromU8(parts["styles.xml"] ?? new Uint8Array()).replace(
    "</office:automatic-styles>",
    `${layout}</office:automatic-styles>`,
  );
  const styles = await stylesAfter(
    page,
    testInfo,
    zipSync({ ...parts, "styles.xml": strToU8(withLayout) }),
    2,
  );
  const pages = [...styles.matchAll(/<style:master-page [^>]*?(?:\/>|>[\s\S]*?<\/style:master-page>)/g)].map(
    ([xml]) => xml,
  );
  const without = pages.filter((xml) => !/<style:(?:header|footer)/.test(xml));
  expect(without).toHaveLength(1);
  expect(pages.filter((xml) => xml.includes(">Kopf<") && xml.includes(">Fuss<")).length).toBeGreaterThan(1);
  // Und kein leerer Platz an ihrer Stelle.
  const name = /style:page-layout-name="([^"]*)"/.exec(without[0] ?? "")?.[1];
  const saved = new RegExp(`<style:page-layout style:name="${name}">[\\s\\S]*?</style:page-layout>`).exec(
    styles,
  )?.[0];
  expect(saved).toMatch(/fo:margin-top="3(?:\.00\d)?cm"/);
  expect(saved).not.toMatch(/<style:(?:header|footer)-style/);
});
