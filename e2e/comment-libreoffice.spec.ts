import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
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

const comment = (text: string, name = "") =>
  `<office:annotation${name && ` office:name="${name}"`} loext:resolved="false"><dc:creator>Anna</dc:creator><dc:date>2026-01-01T10:00:00</dc:date><text:p>${text}</text:p></office:annotation>`;
const end = (name: string) => `<office:annotation-end office:name="${name}"/>`;
const paragraph = (inner: string) => `<text:p>${inner}</text:p>`;

/** Wie LibreOffice sie schreibt: der Text in einem Stück, ohne markierten Text kein Name und kein Ende. */
const TEXT = [
  paragraph(
    `${comment("Am Anfang")}Ein ${comment("Markiert", "a")}Ent${comment("Im Wort")}wurf${end("a")} hier`,
  ),
  paragraph(`Über ${comment("Zwei Absätze", "b")}zwei`),
  paragraph(`${comment("Eine Antwort", "d")}Absätze${end("b")}${end("d")} und${comment("Am Ende")}`),
].join("");
const HEADER = paragraph(
  `Kopf ${comment("In der Kopfzeile", "c")}zeile${end("c")}${comment("Am Ende der Kopfzeile")}`,
);
const FOOTER = paragraph(`${comment("In der Fußzeile")}Fuß`);
const COMMENTS = [
  "Am Anfang",
  "Markiert",
  "Im Wort",
  "Zwei Absätze",
  "Am Ende",
  "In der Kopfzeile",
  "Am Ende der Kopfzeile",
  "In der Fußzeile",
  "Eine Antwort",
];

/** Eine Seitenvorlage für die erste Seite, auf die „Standard“ folgt, und ein Absatz, der sie benutzt. */
const FIRST_PAGE =
  '<style:master-page style:name="Erste" style:page-layout-name="Mpm1" style:next-style-name="Standard"/>';
const FIRST_PARAGRAPH =
  '<style:style style:name="InErste" style:family="paragraph" style:master-page-name="Erste"/>';

/** angebot.odt mit eigenem Text, eigener Kopf- und Fußzeile und einer Vorlage für die erste Seite. */
const withText = (content: string) => {
  const parts = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/angebot.odt")));
  const text = (part: string) => strFromU8(parts[part] ?? new Uint8Array());
  return zipSync({
    ...parts,
    mimetype: [parts.mimetype ?? new Uint8Array(), { level: 0 }],
    "content.xml": strToU8(
      text("content.xml")
        .replace("</office:automatic-styles>", `${FIRST_PARAGRAPH}$&`)
        .replace("</text:sequence-decls>", `$&${content}`),
    ),
    "styles.xml": strToU8(
      text("styles.xml").replace(
        /(<style:master-page style:name="Standard"[^>]*)\/>/,
        `$1><style:header>${HEADER}</style:header><style:footer>${FOOTER}</style:footer></style:master-page>${FIRST_PAGE}`,
      ),
    ),
  });
};

/** Welche der Kommentare in der Datei stehen: der Text davor im Absatz, dann in Klammern der markierte. */
const storedComments = async (page: Page, fileId: string) => {
  const parts = unzipSync(await storedDocx(page, fileId));
  const xml =
    strFromU8(parts["content.xml"] ?? new Uint8Array()) + strFromU8(parts["styles.xml"] ?? new Uint8Array());
  const plain = (part: string) =>
    part.replace(/<office:annotation[ >][\s\S]*?<\/office:annotation>/g, "").replace(/<[^>]*>/g, "");
  return Object.fromEntries(
    [...xml.matchAll(/<office:annotation([ >][\s\S]*?)<\/office:annotation>/g)].map(
      ({ 0: whole, 1: inner = "", index }) => {
        const after = xml.slice(index + whole.length);
        const name = / office:name="([^"]+)"/.exec(inner)?.[1];
        const marked = name
          ? after.slice(0, Math.max(after.indexOf(`<office:annotation-end office:name="${name}"`), 0))
          : "";
        const before = xml
          .slice(0, index)
          .replace(/<office:annotation[ >][\s\S]*?<\/office:annotation>/g, "");
        return [
          COMMENTS.find((text) => inner.includes(`>${text}<`)) ?? inner,
          `${plain(before.slice(before.lastIndexOf("<text:p")))}[${plain(marked)}]`,
        ];
      },
    ),
  );
};

// Sonst stehen sie nur bis zum ersten Speichern in der Spalte (#577).
test("the comments LibreOffice wrote into an .odt stay through two saves", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  const file = testInfo.outputPath("kommentare.odt");
  writeFileSync(file, withText(TEXT));
  await openOwnFolder(page, testInfo);
  await upload(page, file, "kommentare.odt");
  await openDocument(page, "kommentare.odt", errors);
  const fileId = openFileId(page);
  for (const round of [1, 2]) {
    await page.getByTestId("engine-frame").click({ position: { x: 640, y: 600 } });
    await page.keyboard.type("x");
    await save(page);
    expect(await storedComments(page, fileId), `Runde ${round}`).toEqual({
      "Am Anfang": "[]",
      Markiert: "Ein [Entwurf]",
      "Im Wort": "Ein Ent[]",
      "Zwei Absätze": "Über [zweiAbsätze]",
      "Am Ende": "Absätze und[]",
      "In der Kopfzeile": "Kopf [zeile]",
      "Am Ende der Kopfzeile": "Kopf zeile[]",
      "In der Fußzeile": "[]",
      "Eine Antwort": "[Absätze]",
    });
    await page.reload();
    await expectEditorReady(page, errors);
  }
  await page.getByRole("button", { name: "Kommentare", exact: true }).click();
  await expect(page.getByRole("article")).toHaveCount(COMMENTS.length);
});

// Mit einem Seitenumbruch an der Marke wechselte der Konverter dort die Seitenvorlage.
test("a comment in an .odt starts no new page", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  const file = testInfo.outputPath("seiten.odt");
  writeFileSync(
    file,
    withText(`<text:p text:style-name="InErste">Eins</text:p>${paragraph(`Zwei${comment("Am Ende")}`)}`),
  );
  await openOwnFolder(page, testInfo);
  await upload(page, file, "seiten.odt");
  await openDocument(page, "seiten.odt", errors);
  const fileId = openFileId(page);
  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 600 } });
  await page.keyboard.type("x");
  await save(page);
  const content = strFromU8(unzipSync(await storedDocx(page, fileId))["content.xml"] ?? new Uint8Array());
  expect(content).toContain("Am Ende");
  expect(content.match(/style:master-page-name="/g)).toHaveLength(1);
});
