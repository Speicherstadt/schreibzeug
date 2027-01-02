import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import { PDFString } from "pdf-lib";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  openFileId,
  save,
  signUp,
  storedDocx,
} from "./app";
import { canUndo, card, send, slowLine, texts, write } from "./comments-together";
import {
  ANNA,
  comment,
  type Fields,
  JOERG,
  KINDS,
  kinds,
  notesIn,
  openForeignPdf,
  pdfWithNotes,
} from "./foreign-notes";
import { test } from "./test";

/**
 * Anmerkungen, die jemand in einem anderen Programm angelegt hat und deren Autor (/T) in der Datei steht (#748). Eine
 * Anmerkung hat nur einen (ISO 32000-1, Tabelle 170): Wer den Kommentar schreibt, steht dort.
 */

const BEN = "Ben Krämer";

/** Öffnet ein PDF mit dieser Anmerkung von Jörg und einer Antwort darauf von Carla, falls es eine gibt. */
const openForeign = async (page: Page, testInfo: TestInfo, top: Fields, answer?: string) => {
  const reply = { ...KINDS.note, T: PDFString.of("Carla Fremd"), Contents: PDFString.of(answer ?? "") };
  const answers = answer ? [{ fields: reply, replyTo: 0 }] : [];
  const pdf = await pdfWithNotes([{ fields: { ...top, T: JOERG } }, ...answers]);
  await openForeignPdf(page, testInfo, pdf);
  await page.getByRole("button", { name: "Kommentare", exact: true }).click();
};

/** Autor und Text jeder Anmerkung in der Datei, die diese Person speichert. */
const stored = async (page: Page) => {
  await page.bringToFront();
  await canUndo(page);
  await save(page);
  return notesIn(await storedDocx(page, openFileId(page)));
};

/** Ben, mit eigenem Konto, im selben PDF wie Anna. */
const openAsBen = async (anna: Page, browser: Browser, testInfo: TestInfo) => {
  const own = credentialsFor(testInfo);
  const email = own.email.replace("@", "-ben@");
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ben = await context.newPage();
  await signUp(ben, { ...own, name: BEN, email });
  const shares = `/api/nodes/${openFileId(anna)}/shares`;
  const shared = await anna.request.put(shares, { data: { email, role: "edit" } });
  expect(shared.ok(), await shared.text()).toBe(true);
  await ben.goto(anna.url());
  await expectEditorReady(ben, collectErrors(ben));
  await ben.getByRole("button", { name: /^Kommentare/ }).click();
  return ben;
};

for (const kind of kinds) {
  test(`a comment on a ${kind} someone else made is stored under the name of its writer`, async ({
    page,
  }, testInfo) => {
    await openForeign(page, testInfo, KINDS[kind]);
    await comment(page, "Bitte prüfen");
    expect(await stored(page)).toEqual([[ANNA, "Bitte prüfen"]]);

    await page.reload();
    await expectEditorReady(page, []);
    await page.getByRole("button", { name: /^Kommentare/ }).click();
    await expect(card(page)).toContainText("Bitte prüfen");
    await expect(card(page)).toContainText(ANNA);
  });

  test(`taking back a comment on a ${kind} leaves the name of whoever made it, whoever saves`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    await openForeign(anna, testInfo, KINDS[kind]);
    const ben = await openAsBen(anna, browser, testInfo);
    await comment(anna, "Von Anna");
    await expect(texts(ben)).toHaveText(["Von Anna"]);
    await canUndo(anna);
    await anna.getByRole("button", { name: "Rückgängig", exact: true }).click();
    for (const page of [anna, ben]) await expect(card(page).getByText("Von Anna")).toHaveCount(0);
    for (const page of [anna, ben]) expect(await stored(page)).toEqual([["Jörg Fremd", ""]]);
  });
}

test("an answer changes no name, neither of the comment nor of the other answers", async ({
  page,
}, testInfo) => {
  await openForeign(page, testInfo, { ...KINDS.highlight, Contents: PDFString.of("Frage") }, "Von Carla");
  await write(page, "Von Anna");
  await send(page);
  await expect(texts(page)).toHaveText(["Frage", "Von Carla", "Von Anna"]);
  expect(await stored(page)).toEqual([
    ["Jörg Fremd", "Frage"],
    ["Carla Fremd", "Von Carla"],
    [ANNA, "Von Anna"],
  ]);
});

test("a comment on a highlight that has only an answer leaves the name on the answer", async ({
  page,
}, testInfo) => {
  await openForeign(page, testInfo, KINDS.highlight, "Von Carla");
  await comment(page, "Von Anna");
  expect(await stored(page)).toEqual([
    [ANNA, "Von Anna"],
    ["Carla Fremd", "Von Carla"],
  ]);
});

for (const kind of kinds)
  test(`two first comments on a ${kind} at the same moment keep their names, whoever saves`, async ({
    page: anna,
    browser,
  }, testInfo) => {
    const line = await slowLine(anna);
    await openForeign(anna, testInfo, KINDS[kind]);
    const ben = await openAsBen(anna, browser, testInfo);
    await canUndo(anna);
    line.hold();
    await comment(anna, "Von Anna");
    await comment(ben, "Von Ben");
    await line.othersFirst();
    line.release();
    for (const page of [anna, ben]) await expect(texts(page)).toHaveText(["Von Ben", "Von Anna"]);
    for (const page of [anna, ben])
      expect(await stored(page)).toEqual([
        [BEN, "Von Ben"],
        [ANNA, "Von Anna"],
      ]);
  });

for (const [name, answer] of [
  ["highlight", undefined],
  ["highlight that had an answer", "Von Carla"],
] as const)
  test(`a deleted comment gives the ${name} back the name of whoever made it`, async ({ page }, testInfo) => {
    await openForeign(page, testInfo, KINDS.highlight, answer);
    await comment(page, "Von Anna");
    await card(page).getByRole("button", { name: "Kommentar löschen" }).click();
    await expect(card(page)).toHaveCount(0);
    expect(await stored(page)).toEqual([["Jörg Fremd", ""]]);
  });

test("a deleted comment gives the answered highlight back its name, whoever saves", async ({
  page: anna,
  browser,
}, testInfo) => {
  await openForeign(anna, testInfo, KINDS.highlight, "Von Carla");
  const ben = await openAsBen(anna, browser, testInfo);
  await comment(anna, "Von Anna");
  await expect(texts(ben)).toHaveText(["Von Anna", "Von Carla"]);
  await card(anna).getByRole("button", { name: "Kommentar löschen" }).click();
  for (const page of [anna, ben]) await expect(card(page)).toHaveCount(0);
  for (const page of [anna, ben]) expect(await stored(page)).toEqual([["Jörg Fremd", ""]]);
});
