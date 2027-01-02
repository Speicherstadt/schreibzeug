import { expect } from "@playwright/test";
import { PDFHexString, PDFString } from "pdf-lib";
import { canUndo, card } from "./comments-together";
import { encryptedPdf } from "./encrypted-pdf";
import {
  ANNA,
  comment,
  JOERG,
  KINDS,
  kinds,
  notesIn,
  openForeignPdf,
  pdfWithNotes,
  saveAsNewPdf,
} from "./foreign-notes";
import { test } from "./test";

/**
 * „Seiten → Als neues PDF speichern“ schreibt drawingfile.wasm statt x2t (#776, engine/scripts): Auch dort steht jeder
 * Kommentar unter dem Namen der Person, die ihn schrieb, und kein anderer Name ändert sich.
 */

/** Autor und Text in jeder Schreibweise, die PDF kennt (ISO 32000-2, 7.9.2), jede Anmerkung von jemand anderem. */
const OTHERS = [
  { T: JOERG, Contents: PDFString.of("Gr\\374\\337e von J\\366rg") },
  {
    T: PDFString.of("\\376\\377\\000J\\000\\374\\000r\\000g\\000e\\000n"),
    Contents: PDFString.of("\\376\\377\\000\\304\\000r\\000g\\000e\\000r\\000\\040\\040\\254"),
  },
  {
    T: PDFString.of("\\357\\273\\277\\303\\204nne"),
    Contents: PDFString.of("\\357\\273\\277F\\303\\274nf \\342\\202\\254"),
  },
  { T: PDFHexString.of("47F6747A"), Contents: PDFHexString.of("53FC64") },
  { T: PDFString.of("Carla Fremd"), Contents: PDFString.of("Ohne Umlaut") },
].map((texts, index) => ({
  fields: { ...KINDS.note, Rect: [400, 700 - index * 60, 420, 720 - index * 60], ...texts },
}));
const OTHER_NOTES = [
  ["Jörg Fremd", "Grüße von Jörg"],
  ["Jürgen", "Ärger €"],
  ["Änne", "Fünf €"],
  ["Götz", "Süd"],
  ["Carla Fremd", "Ohne Umlaut"],
];

for (const kind of kinds)
  test(`a comment on a ${kind} someone else made goes into a new PDF under its writer's name`, async ({
    page,
  }, testInfo) => {
    await openForeignPdf(page, testInfo, await pdfWithNotes([{ fields: { ...KINDS[kind], T: JOERG } }]));
    await page.getByRole("button", { name: "Kommentare", exact: true }).click();
    await comment(page, "Bitte prüfen, Jörg");
    expect(await notesIn(await saveAsNewPdf(page))).toEqual([[ANNA, "Bitte prüfen, Jörg"]]);
  });

test("a comment taken back leaves the name of whoever made the note in a new PDF", async ({
  page,
}, testInfo) => {
  await openForeignPdf(page, testInfo, await pdfWithNotes([{ fields: { ...KINDS.highlight, T: JOERG } }]));
  await page.getByRole("button", { name: "Kommentare", exact: true }).click();
  await comment(page, "Von mir");
  await canUndo(page);
  await page.getByRole("button", { name: "Rückgängig", exact: true }).click();
  await expect(card(page).getByText("Von mir")).toHaveCount(0);
  expect(await notesIn(await saveAsNewPdf(page))).toEqual([["Jörg Fremd", ""]]);
});

test("a new PDF without any change keeps every author and text", async ({ page }, testInfo) => {
  const original = await pdfWithNotes(OTHERS);
  expect(await notesIn(original)).toEqual(OTHER_NOTES);
  await openForeignPdf(page, testInfo, original);
  expect(await notesIn(await saveAsNewPdf(page))).toEqual(OTHER_NOTES);
});

test("a comment changes only the author of its own note in a new PDF", async ({ page }, testInfo) => {
  const own = { fields: { ...KINDS.highlight, T: JOERG } };
  await openForeignPdf(page, testInfo, await pdfWithNotes([...OTHERS, own]));
  await page.getByRole("button", { name: "Kommentare", exact: true }).click();
  await comment(page, "Von mir");
  expect(await notesIn(await saveAsNewPdf(page))).toEqual([...OTHER_NOTES, [ANNA, "Von mir"]]);
});

test("a PDF without annotations stays without them in a new PDF", async ({ page }, testInfo) => {
  await openForeignPdf(page, testInfo, await pdfWithNotes([]));
  expect(await notesIn(await saveAsNewPdf(page))).toEqual([]);
});

test("a new PDF from an encrypted one keeps author and text", async ({ page }, testInfo) => {
  const names = { title: "C\xe4rl", author: "\xdcber", text: "K\xe4se" };
  await openForeignPdf(page, testInfo, encryptedPdf(names));
  expect(await notesIn(await saveAsNewPdf(page))).toEqual([["Über", "Käse"]]);
});
