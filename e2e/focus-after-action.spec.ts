import { join } from "node:path";
import { expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  createFile,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedXml,
  upload,
} from "./app";

/**
 * Wo der Fokus steht, wenn ein Feld oder Knopf nach der Aktion verschwindet oder sich sperrt (#376): Dateiname,
 * Sprechblase einer Änderung und Kommentarspalte. Menüs, Leisten und Dialoge: focus-menus.spec.ts.
 */

const frame = (page: Page) => page.getByTestId("engine-frame");
const engineInput = (page: Page) => page.frameLocator('[data-testid="engine-frame"]').locator("#area_id");
const panel = (page: Page) => page.getByRole("complementary");
const title = (page: Page) => page.getByLabel("Dateiname");

const open = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await frame(page).click({ position: { x: 300, y: 210 } });
  return openFileId(page);
};

const menu = async (page: Page, name: string, entry: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name, exact: true }).click();
  await page.getByRole("menu", { name }).locator("[role^=menuitem]").filter({ hasText: entry }).click();
};

const expectTypingArrives = async (page: Page, fileId: string) => {
  await page.keyboard.type("Weiter");
  await save(page);
  expect(await storedXml(page, fileId)).toContain("Weiter");
};

const paragraphs = (xml: string) => xml.match(/<w:p[ >]/g)?.length;

test("typing goes on in the document after renaming with Enter, which adds no line there", async ({
  page,
}, testInfo) => {
  const fileId = await open(page, testInfo);
  const before = paragraphs(await storedXml(page, fileId));
  await title(page).fill("umbenannt");
  await page.keyboard.press("Enter");
  await expectTypingArrives(page, fileId);
  expect(paragraphs(await storedXml(page, fileId))).toBe(before);
  await expect(title(page)).toHaveValue("umbenannt");
});

test("typing goes on in the document after Escape in the name, which stays", async ({ page }, testInfo) => {
  const fileId = await open(page, testInfo);
  await title(page).fill("umbenannt");
  await page.keyboard.press("Escape");
  await expect(engineInput(page)).toBeFocused();
  await expectTypingArrives(page, fileId);
  await expect(title(page)).toHaveValue("hello");
});

test("keys already on their way when Escape is pressed in the name do not rename the file", async ({
  page,
}, testInfo) => {
  const fileId = await open(page, testInfo);
  const renames: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "PATCH") renames.push(request.postData() ?? "");
  });
  await title(page).click();
  // Ohne aufeinander zu warten, wie Tasten, die sich stauen, während die Seite noch rechnet.
  await Promise.all(["Escape", ..."Weiter"].map((key) => page.keyboard.press(key)));
  await expect(engineInput(page)).toBeFocused();
  await save(page);
  expect(await storedXml(page, fileId)).toContain("Weiter");
  await expect(title(page)).toHaveValue("hello");
  expect(renames).toEqual([]);
});

test("typing goes on in a note after renaming with Enter", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Notiz");
  const text = page.getByTestId("text-editor").locator(".cm-content");
  await text.click();
  await page.keyboard.type("Eins");
  await title(page).fill("umbenannt");
  await page.keyboard.press("Enter");
  await page.keyboard.type(" zwei");
  await expect(text).toHaveText("Eins zwei");
});

for (const button of ["Änderung annehmen", "Änderung ablehnen"])
  for (const { way, press } of [
    { way: "the mouse", press: (page: Page) => page.getByRole("button", { name: button }).click() },
    { way: "Enter", press: (page: Page) => page.getByRole("button", { name: button }).press("Enter") },
  ])
    test(`typing goes on in the document after „${button}“ with ${way}`, async ({ page }, testInfo) => {
      const fileId = await open(page, testInfo);
      await menu(page, "Überprüfen", "Änderungen nachverfolgen");
      await frame(page).click({ position: { x: 400, y: 260 } });
      await page.keyboard.press("Control+Home");
      await page.keyboard.type("Neu ");
      await page.keyboard.press("ArrowLeft");
      await press(page);
      await expect(page.getByRole("region", { name: "Änderung" })).toHaveCount(0);
      await expect(engineInput(page)).toBeFocused();
      await expectTypingArrives(page, fileId);
    });

const addComment = async (page: Page, text: string) => {
  await menu(page, "Einfügen", "Kommentar");
  await panel(page).getByRole("textbox").first().fill(text);
  await page.keyboard.press("Control+Enter");
  await expect(panel(page).getByText(text)).toBeVisible();
};
const card = (page: Page, text: string) => panel(page).getByRole("article").filter({ hasText: text });

test("deleting comments with the keyboard leads to the next card, else the one before, at last to closing", async ({
  page,
}, testInfo) => {
  await open(page, testInfo);
  for (const text of ["Eins", "Zwei", "Drei"]) await addComment(page, text);
  const texts = await panel(page).getByRole("article").locator("p").allInnerTexts();
  expect(texts).toHaveLength(3);
  const [first = "", second = "", third = ""] = texts;
  const remove = (text: string) => card(page, text).getByRole("button", { name: "Kommentar löschen" });

  await remove(second).press("Enter");
  await expect(card(page, third)).toBeFocused();
  await expect(card(page, third)).toHaveCSS("outline-style", "solid");
  // Von der Karte geht es mit Tab zu ihren eigenen Knöpfen.
  await page.keyboard.press("Tab");
  await expect(card(page, third).locator(":focus")).toHaveCount(1);

  await remove(third).press("Space");
  await expect(card(page, first)).toBeFocused();
  await remove(first).press("Enter");
  await expect(panel(page).getByRole("button", { name: "Kommentare schließen" })).toBeFocused();
});

test("the card keeps the focus when the person comes back from another window", async ({
  page,
}, testInfo) => {
  await open(page, testInfo);
  for (const text of ["Eins", "Zwei"]) await addComment(page, text);
  const cards = panel(page).getByRole("article");
  await cards.first().getByRole("button", { name: "Kommentar löschen" }).press("Enter");
  await expect(cards).toHaveCount(1);
  await expect(cards).toBeFocused();
  // Nachgestellt: Beim Wechsel des Fensters kommt `blur`, und die Karte bleibt das aktive Element. Playwrights
  // Chromium ohne Fenster (headless shell), wie in der CI, gibt den Fokus an einen zweiten Tab nicht ab.
  await cards.evaluate(async (element) => {
    element.dispatchEvent(new FocusEvent("blur"));
    for (const _ of [1, 2]) await new Promise(requestAnimationFrame);
  });
  await expect(cards).toBeFocused();
});

test("a screen reader hears of the card that got the focus that it is resolved", async ({
  page,
}, testInfo) => {
  await open(page, testInfo);
  await addComment(page, "Bitte prüfen");
  await expect(card(page, "Bitte prüfen")).toHaveAccessibleDescription("Bitte prüfen");
  await card(page, "Bitte prüfen").getByRole("button", { name: "Als erledigt markieren" }).click();
  await expect(card(page, "Bitte prüfen")).toHaveAccessibleDescription("Erledigt Bitte prüfen");
});

test("a click on a comment's text puts no ring around the card", async ({ page }, testInfo) => {
  await open(page, testInfo);
  await addComment(page, "Bitte prüfen");
  await panel(page).getByText("Bitte prüfen").click();
  await page.keyboard.press("Shift");
  await expect(card(page, "Bitte prüfen")).not.toBeFocused();
});

test("accepting a change with Enter leads into the document, also from the comments", async ({
  page,
}, testInfo) => {
  const fileId = await open(page, testInfo);
  await menu(page, "Überprüfen", "Änderungen nachverfolgen");
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("Neu ");
  await page.keyboard.press("ArrowLeft");
  await addComment(page, "Bitte prüfen");
  // Der Fokus kommt erst nach der Karte ins Dokument; vorher ginge Strg+Ende ins Leere.
  await expect(engineInput(page)).toBeFocused();
  await page.keyboard.press("Control+End");
  await expect(page.getByRole("region", { name: "Änderung" })).toHaveCount(0);
  await card(page, "Bitte prüfen").getByRole("button").first().press("Enter");
  await page.getByRole("button", { name: "Änderung annehmen" }).press("Enter");
  await expect(page.getByRole("region", { name: "Änderung" })).toHaveCount(0);
  await expect(engineInput(page)).toBeFocused();
  await expectTypingArrives(page, fileId);
});

test("Enter that only confirms a word being composed does not leave the name", async ({ page }, testInfo) => {
  await open(page, testInfo);
  await title(page).fill("にほん");
  await title(page).dispatchEvent("keydown", { key: "Enter", isComposing: true, bubbles: true });
  await expect(title(page)).toBeFocused();
});

test("answering with the keyboard leads back into the field for the next answer", async ({
  page,
}, testInfo) => {
  await open(page, testInfo);
  await addComment(page, "Bitte prüfen");
  await panel(page).getByRole("textbox").fill("Mache ich");
  await panel(page).getByRole("button", { name: "Antworten" }).press("Enter");
  await expect(panel(page).getByText("Mache ich")).toBeVisible();
  await expect(panel(page).getByRole("textbox")).toBeFocused();
  await expect(panel(page).getByRole("textbox")).toHaveValue("");
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });

  test("renaming with Enter puts no field in focus, which would open the keyboard", async ({
    page,
  }, testInfo) => {
    await open(page, testInfo);
    await title(page).tap();
    await title(page).fill("umbenannt");
    await page.keyboard.press("Enter");
    await expect(page.locator("body")).toBeFocused();
    await expect(title(page)).toHaveValue("umbenannt");
  });

  test("Escape in the name leads into the document, as it comes from a real keyboard", async ({
    page,
  }, testInfo) => {
    await open(page, testInfo);
    await title(page).tap();
    await page.keyboard.press("Escape");
    await expect(engineInput(page)).toBeFocused();
  });

  test("answering with a keyboard leads to the card, not into the field", async ({ page }, testInfo) => {
    await open(page, testInfo);
    await page.getByRole("button", { name: "Werkzeuge" }).tap();
    await addComment(page, "Bitte prüfen");
    await panel(page).getByRole("textbox").fill("Mache ich");
    await panel(page).getByRole("button", { name: "Antworten" }).press("Enter");
    await expect(card(page, "Bitte prüfen")).toBeFocused();
    await card(page, "Bitte prüfen").getByRole("button", { name: "Kommentar löschen" }).tap();
    await expect(panel(page).getByRole("article")).toHaveCount(0);
    await expect(page.locator("body")).toBeFocused();
  });
});
