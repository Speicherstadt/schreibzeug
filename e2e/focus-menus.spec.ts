import { join } from "node:path";
import { expect, type Locator, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  storedDocx,
  storedXml,
  upload,
} from "./app";
import { paragraphTexts, partXml } from "./docx";
import { formulaBar, goTo } from "./sheet";

/**
 * Wohin der Tastaturfokus nach Menüs und Werkzeugleiste geht (WCAG 2.2, 2.4.3; #285): mit der Maus
 * bedient ins Dokument, mit der Tastatur zurück auf den Knopf, nach einer Wahl in der Menüleiste auch
 * dann ins Dokument, außer auf Touch-Geräten. Suchleiste und Dialoge: focus.spec.ts.
 */

const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);

const frame = (page: Page) => page.getByTestId("engine-frame");
const engineInput = (page: Page) => page.frameLocator('[data-testid="engine-frame"]').locator("#area_id");
const tool = (page: Page, name: string) =>
  page.getByRole("toolbar").first().getByRole("button", { name, exact: true });
const contextMenu = (page: Page) => page.getByRole("menu", { name: "Kontextmenü" });
const menuTitle = (page: Page, name: string) =>
  page.getByRole("menubar").getByRole("menuitem", { name, exact: true });

/** Eine Datei aus test-files/ im Editor, der Klick ins Dokument schon getan. */
const open = async (page: Page, testInfo: TestInfo, name: string): Promise<string> => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, testFile(name), name);
  await openDocument(page, name, errors);
  await frame(page).click({ position: { x: 640, y: 210 } });
  return openFileId(page);
};

const rightClick = async (page: Page) => {
  await frame(page).click({ position: { x: 500, y: 210 }, button: "right" });
  await expect(contextMenu(page)).toBeVisible();
};

const expectTypingInDocument = async (page: Page, fileId: string, text = "Neu wort") => {
  await expect(engineInput(page)).toBeFocused();
  await page.keyboard.type(text);
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
  await save(page);
  expect(await storedXml(page, fileId)).toContain(text);
};

test.describe("the context menu", () => {
  test("leads back into the text after Escape", async ({ page }, testInfo) => {
    const fileId = await open(page, testInfo, "hello.docx");
    await rightClick(page);
    await page.keyboard.press("Escape");
    await expect(contextMenu(page)).toHaveCount(0);
    await expectTypingInDocument(page, fileId);
  });

  test("leads back into the text after an entry, but stays in a dialog it opened", async ({
    page,
  }, testInfo) => {
    await open(page, testInfo, "hello.docx");
    await rightClick(page);
    await contextMenu(page).getByRole("menuitem", { name: "Alles auswählen" }).click();
    await expect(engineInput(page)).toBeFocused();

    await rightClick(page);
    await contextMenu(page).getByRole("menuitem", { name: "Link" }).first().click();
    const address = page.getByRole("dialog").getByLabel("Adresse");
    await expect(address).toBeVisible();
    await page.keyboard.type("example.org");
    await expect(address).toHaveValue("example.org");
    await page.keyboard.press("Escape");
    await expect(engineInput(page)).toBeFocused();

    await rightClick(page);
    await contextMenu(page).getByRole("menuitem", { name: "Kommentar" }).click();
    await expect(page.getByRole("complementary").getByRole("textbox")).toBeFocused();
  });

  for (const name of ["preise.xlsx", "formular.pdf"])
    test(`leads back into ${name} after Escape and after copying`, async ({ page }, testInfo) => {
      await open(page, testInfo, name);
      await rightClick(page);
      await page.keyboard.press("Escape");
      await expect(engineInput(page)).toBeFocused();
      await rightClick(page);
      await contextMenu(page).getByRole("menuitem", { name: "Kopieren" }).click();
      await expect(contextMenu(page)).toHaveCount(0);
      await expect(engineInput(page)).toBeFocused();
    });
});

test.describe("with the mouse, typing goes on in the document", () => {
  test("after a button of the toolbar, which the space bar does not press again", async ({
    page,
  }, testInfo) => {
    const fileId = await open(page, testInfo, "hello.docx");
    await tool(page, "Fett").click();
    await expectTypingInDocument(page, fileId);
    await expect(tool(page, "Fett")).toHaveAttribute("aria-pressed", "true");
  });

  test("after the colours, the table and the spacing, picked or left with Escape", async ({
    page,
  }, testInfo) => {
    const fileId = await open(page, testInfo, "hello.docx");
    await tool(page, "Schriftfarbe").click();
    await page
      .getByRole("group", { name: "Schriftfarben" })
      .getByRole("button", { name: "Rot", exact: true })
      .click();
    await expect(engineInput(page)).toBeFocused();
    await tool(page, "Schriftfarbe").click();
    await page.keyboard.press("Escape");
    await expect(engineInput(page)).toBeFocused();
    await tool(page, "Zeilenabstand und Einzug").click();
    await page.getByRole("menuitem", { name: /vergrößern/ }).click();
    await expect(engineInput(page)).toBeFocused();
    await tool(page, "Tabelle").click();
    await page.keyboard.press("Escape");
    await expect(engineInput(page)).toBeFocused();
    await tool(page, "Tabelle").click();
    await page.getByRole("button", { name: "Tabelle 2 × 2" }).click();
    await expectTypingInDocument(page, fileId);
  });

  test("after an entry of the menu bar and after leaving it with Escape", async ({ page }, testInfo) => {
    const fileId = await open(page, testInfo, "hello.docx");
    await menuTitle(page, "Format").click();
    await page.keyboard.press("Escape");
    await expect(engineInput(page)).toBeFocused();
    await menuTitle(page, "Format").click();
    await page.getByRole("menuitemcheckbox", { name: /^Fett/ }).click();
    await expectTypingInDocument(page, fileId);
  });

  test("in a presentation, after a layout", async ({ page }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await createFile(page, "Präsentation", "Folien");
    await expectEditorReady(page, errors);
    await tool(page, "Neue Folie").click();
    await page.getByRole("menu", { name: "Neue Folie" }).getByRole("menuitem").first().click();
    await expect(page.getByTestId("slide-position")).toContainText("2");
    await expect(engineInput(page)).toBeFocused();
  });

  test("in a spreadsheet, after sorting", async ({ page }, testInfo) => {
    await open(page, testInfo, "preise.xlsx");
    await tool(page, "Sortieren").click();
    await page.getByRole("menuitem", { name: /^Aufsteigend/ }).click();
    await expect(engineInput(page)).toBeFocused();
  });
});

test("with the keyboard, the focus goes back to the button", async ({ page }, testInfo) => {
  await open(page, testInfo, "hello.docx");
  await page.keyboard.press("F6");
  await expect(menuTitle(page, "Datei")).toBeFocused();
  // Rechts durch die offenen Menüs: nach der Wahl geht es ins Dokument.
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(engineInput(page)).toBeFocused();

  await page.keyboard.press("F6");
  await page.keyboard.press("F6");
  const color = tool(page, "Schriftfarbe");
  for (let i = 0; i < 20 && !(await color.evaluate((button) => button === document.activeElement)); i++)
    await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("group", { name: "Schriftfarben" })).toHaveCount(0);
  await expect(color).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await expect(color).not.toBeFocused();
  await expect(page.getByRole("toolbar").first().locator("button:focus")).toHaveCount(1);
});

/** Wählt in der Menüleiste nur mit der Tastatur. */
const pickWithKeys = async (page: Page, menu: string, entry: RegExp) => {
  const goTo = async (target: Locator, key: string) => {
    for (let i = 0; i < 60 && !(await target.evaluate((found) => found === document.activeElement)); i++)
      await page.keyboard.press(key);
  };
  await page.keyboard.press("F6");
  await goTo(menuTitle(page, menu), "ArrowRight");
  await page.keyboard.press("ArrowDown");
  await goTo(
    page.getByRole("menu", { name: menu }).locator("[role^=menuitem]").filter({ hasText: entry }),
    "ArrowDown",
  );
  await page.keyboard.press("Enter");
};

test.describe("an entry of the menu bar chosen with the keyboard", () => {
  test("keeps the focus where the command put it", async ({ page }, testInfo) => {
    const fileId = await open(page, testInfo, "hello.docx");
    await pickWithKeys(page, "Einfügen", /^Fußnote/);
    await expect(engineInput(page)).toBeFocused();
    await page.keyboard.type("Quelle");
    await save(page);
    expect(partXml(await storedDocx(page, fileId), "word/footnotes.xml")).toContain("Quelle");
  });

  test("leads into the document after the dialog it opened", async ({ page }, testInfo) => {
    await open(page, testInfo, "hello.docx");
    await pickWithKeys(page, "Einfügen", /^Link/);
    await expect(page.getByRole("dialog").getByLabel("Adresse")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(engineInput(page)).toBeFocused();
  });
});

test("Escape after moving to another menu with the mouse leads into the document", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, "hello.docx");
  await menuTitle(page, "Datei").click();
  await menuTitle(page, "Format").hover();
  await expect(page.getByRole("menu", { name: "Format" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(engineInput(page)).toBeFocused();
});

for (const { way, ask } of [
  { way: "the toolbar", ask: (page: Page) => tool(page, "Kommentar hinzufügen").click() },
  {
    way: "the context menu",
    ask: async (page: Page) => {
      await rightClick(page);
      await contextMenu(page).getByRole("menuitem", { name: "Kommentar" }).click();
    },
  },
])
  test(`a second comment from ${way} goes into its field, not over the selection`, async ({
    page,
  }, testInfo) => {
    const fileId = await open(page, testInfo, "hello.docx");
    const field = page.getByRole("complementary").getByRole("textbox");
    await ask(page);
    await expect(field).toBeFocused();
    await frame(page).click({ position: { x: 400, y: 210 } });
    await expect(engineInput(page)).toBeFocused();
    await page.keyboard.press("Control+a");
    await ask(page);
    await expect(field).toBeFocused();
    await page.keyboard.type("Stimmt das");
    await expect(field).toHaveValue("Stimmt das");
    expect(await storedXml(page, fileId)).toContain("Hallo Schreibzeug");
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "false");
  });

test("a font picked with the mouse leads into the document, one picked with the keyboard stays", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, "hello.docx");
  const font = page.getByRole("toolbar").first().getByLabel("Schriftart", { exact: true });
  await font.click();
  // Die Liste des Browsers ist kein Teil der Seite: Playwright wählt für die Maus.
  await font.selectOption({ index: 2 });
  await expect(engineInput(page)).toBeFocused();
  await font.focus();
  await page.keyboard.press("ArrowDown");
  await font.selectOption({ index: 3 });
  await expect(font).toBeFocused();
});

for (const keys of ["Control+f", "Control+h"])
  test(`${keys} with the search bar open goes back to the search, with its text selected`, async ({
    page,
  }, testInfo) => {
    await open(page, testInfo, "hello.docx");
    const input = page.getByRole("search").getByLabel("Suchen", { exact: true });
    await page.keyboard.press(keys);
    await input.fill("Hallo");
    await frame(page).click({ position: { x: 640, y: 210 } });
    await expect(engineInput(page)).toBeFocused();
    await page.keyboard.press(keys);
    await expect(input).toBeFocused();
    await page.keyboard.type("Schreib");
    await expect(input).toHaveValue("Schreib");
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "false");
  });

test.describe("around the document, with the mouse", () => {
  test("a sheet's tab and a new sheet lead into the sheet, renaming into its dialog", async ({
    page,
  }, testInfo) => {
    await open(page, testInfo, "preise.xlsx");
    const tabs = page.getByRole("tab");
    const count = await tabs.count();
    await page.getByRole("button", { name: "Blatt hinzufügen" }).click();
    await expect(tabs).toHaveCount(count + 1);
    await expect(engineInput(page)).toBeFocused();
    await page.keyboard.type("Zwei neue Blätter");
    await page.keyboard.press("Enter");
    await expect(tabs).toHaveCount(count + 1);

    await tabs.first().click();
    await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
    await expect(engineInput(page)).toBeFocused();
    await goTo(page, "F9");
    await tabs.last().click();
    await tabs.first().click();
    await page.keyboard.type("77");
    await page.keyboard.press("Enter");
    await goTo(page, "F9");
    await expect(formulaBar(page)).toHaveValue("77");

    await tabs.first().dblclick();
    await expect(page.getByRole("dialog").getByRole("textbox")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(engineInput(page)).toBeFocused();
    await tabs.last().press("Enter");
    await expect(tabs.last()).toHaveAttribute("aria-selected", "true");
    await expect(tabs.last()).toBeFocused();
  });

  test("“Speichern” leads back into the text", async ({ page }, testInfo) => {
    const fileId = await open(page, testInfo, "hello.docx");
    await page.keyboard.type("Eins");
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
    await save(page);
    await expectTypingInDocument(page, fileId, "Zwei");
  });

  test("no key typed right after the click on “Speichern” is lost", async ({ page }, testInfo) => {
    const fileId = await open(page, testInfo, "hello.docx");
    await page.keyboard.press("Control+End");
    await page.keyboard.type("Start ");
    const button = await page.getByRole("button", { name: "Speichern", exact: true }).boundingBox();
    if (!button) throw new Error("The save button is not visible.");
    // Ohne zu warten: Während die Engine die Datei schreibt, steht die Seite, und die Tasten stauen sich.
    await page.mouse.click(button.x + button.width / 2, button.y + button.height / 2);
    await page.keyboard.type("Eins zwei");
    await expect
      .poll(async () => paragraphTexts(await storedXml(page, fileId)).at(-1), { timeout: 30_000 })
      .toContain("Start Eins zwei");
  });

  test("a comment sent and the comments closed lead back into the text", async ({ page }, testInfo) => {
    const fileId = await open(page, testInfo, "hello.docx");
    const panel = page.getByRole("complementary");
    await rightClick(page);
    await contextMenu(page).getByRole("menuitem", { name: "Kommentar" }).click();
    await panel.getByRole("textbox").fill("Bitte prüfen");
    await page.keyboard.press("Control+Enter");
    await expect(panel.getByText("Bitte prüfen")).toBeVisible();
    await expect(engineInput(page)).toBeFocused();

    await panel.getByRole("button", { name: "Kommentare schließen" }).click();
    await expect(panel).toHaveCount(0);
    await expect(engineInput(page)).toBeFocused();
    await page
      .getByRole("banner")
      .getByRole("button", { name: /^Kommentare/ })
      .click();
    await expect(panel).toBeVisible();
    await expectTypingInDocument(page, fileId);
  });
});

for (const { where, key, text } of [
  { where: "a selection", key: "Control+a", text: "Hallo Schreibzeug" },
  { where: "the word at the cursor", key: "Control+Home", text: "Hallo" },
])
  test(`typing after a comment on ${where} keeps the text and the comment`, async ({ page }, testInfo) => {
    const fileId = await open(page, testInfo, "hello.docx");
    const panel = page.getByRole("complementary");
    await page.keyboard.press(key);
    await tool(page, "Kommentar hinzufügen").click();
    await panel.getByRole("textbox").fill("Bitte prüfen");
    await page.keyboard.press("Control+Enter");
    await expect(panel.getByText("Bitte prüfen")).toBeVisible();
    await expect(engineInput(page)).toBeFocused();
    await page.keyboard.type("Neu");
    await save(page);
    await expect(panel.getByText("Bitte prüfen")).toBeVisible();
    const xml = await storedXml(page, fileId);
    expect(xml).toContain("Neu");
    expect(xml).toContain(text);
    expect(xml).toContain("Schreibzeug");
  });

test("typing goes on in the document after an entry of the menu bar chosen with the keyboard", async ({
  page,
}, testInfo) => {
  const fileId = await open(page, testInfo, "hello.docx");
  await pickWithKeys(page, "Einfügen", /^Seitenumbruch/);
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.keyboard.type("Das ist ein neuer Absatz");
  await save(page);
  const xml = await storedXml(page, fileId);
  // Das Leerzeichen öffnete sonst das Menü und wählte darin den ersten Eintrag.
  expect(xml).not.toContain("<w:tbl>");
  expect(xml).toContain("Das ist ein neuer Absatz");
});

test("with the mouse, a menu left with the keyboard before leads into the document, too", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, "hello.docx");
  await menuTitle(page, "Format").focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(menuTitle(page, "Format")).toBeFocused();
  await menuTitle(page, "Format").click();
  await page.getByRole("menuitemcheckbox", { name: /^Kursiv/ }).click();
  await expect(engineInput(page)).toBeFocused();
});

test("with the mouse, a palette used with the keyboard before leads into the document, too", async ({
  page,
}, testInfo) => {
  await open(page, testInfo, "hello.docx");
  const color = tool(page, "Schriftfarbe");
  await color.focus();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(color).toBeFocused();
  await color.click();
  await page
    .getByRole("group", { name: "Schriftfarben" })
    .getByRole("button", { name: "Rot", exact: true })
    .click();
  await expect(engineInput(page)).toBeFocused();
});

test.describe("on a tablet with a keyboard", () => {
  test.use({ viewport: { width: 1024, height: 768 }, hasTouch: true, isMobile: true });

  test("an entry of the menu bar leaves the focus on its title, not in the document", async ({
    page,
  }, testInfo) => {
    await open(page, testInfo, "hello.docx");
    await pickWithKeys(page, "Format", /^Fett/);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(menuTitle(page, "Format")).toBeFocused();
  });

  test("a dialog from the menu bar, closed with Enter, leads back to the title", async ({
    page,
  }, testInfo) => {
    await open(page, testInfo, "hello.docx");
    await pickWithKeys(page, "Hilfe", /^Über/);
    const dialog = page.getByRole("dialog");
    await dialog
      .getByRole("button", { name: /Schließen|OK/ })
      .first()
      .press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(menuTitle(page, "Hilfe")).toBeFocused();
  });
});

test("resolving, answering and deleting a comment with the mouse lead back into the text", async ({
  page,
}, testInfo) => {
  const fileId = await open(page, testInfo, "hello.docx");
  const panel = page.getByRole("complementary");
  await tool(page, "Kommentar hinzufügen").click();
  await panel.getByRole("textbox").fill("Bitte prüfen");
  await page.keyboard.press("Control+Enter");
  await panel.getByRole("textbox").fill("Mache ich");
  await panel.getByRole("button", { name: "Antworten" }).click();
  await expect(panel.getByText("Mache ich")).toBeVisible();
  await expect(engineInput(page)).toBeFocused();
  await panel.getByRole("button", { name: "Als erledigt markieren" }).click();
  await expect(engineInput(page)).toBeFocused();
  await page.keyboard.type("Ein zwei");
  // Auf dem Knopf öffnete die Leertaste den Kommentar wieder.
  await expect(panel.getByRole("article")).toHaveAttribute("data-resolved", "true");
  await panel.getByRole("button", { name: "Kommentar löschen" }).click();
  await expect(panel.getByRole("article")).toHaveCount(0);
  await expectTypingInDocument(page, fileId, " drei");
});

test("typing after a comment goes on in the text box it is on", async ({ page }, testInfo) => {
  const fileId = await open(page, testInfo, "hello.docx");
  await menuTitle(page, "Einfügen").click();
  await page.getByRole("menuitem", { name: "Textfeld", exact: true }).click();
  await page.keyboard.type("Im Feld");
  await tool(page, "Kommentar hinzufügen").click();
  await page.getByRole("complementary").getByRole("textbox").fill("Bitte prüfen");
  await page.keyboard.press("Control+Enter");
  await expect(engineInput(page)).toBeFocused();
  await page.keyboard.type("Neu wort");
  await save(page);
  const box = /<w:txbxContent>[\s\S]*?<\/w:txbxContent>/.exec(await storedXml(page, fileId))?.[0];
  expect(box).toContain("Im ");
  expect(box).toContain("Feld");
  expect(box).toContain("Neu wort");
});

test("typing after a comment in a presentation keeps the selected text", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, testFile("vortrag.pptx"), "vortrag.pptx");
  await openDocument(page, "vortrag.pptx", errors);
  const fileId = openFileId(page);
  const box = await frame(page).boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  // In den Titel, wie editTitle in presentation.spec.ts.
  await frame(page).click({ position: { x: 260 + (box.width - 260) / 2, y: box.height * 0.4 } });
  await page.keyboard.press("Control+a");
  await menuTitle(page, "Einfügen").click();
  await page.getByRole("menuitem", { name: "Kommentar" }).click();
  await page.getByRole("complementary").getByRole("textbox").fill("Bitte prüfen");
  await page.keyboard.press("Control+Enter");
  await expect(engineInput(page)).toBeFocused();
  await page.keyboard.type("Neu wort");
  await save(page);
  const slide = partXml(await storedDocx(page, fileId), "ppt/slides/slide1.xml");
  const title = [...slide.matchAll(/<a:t>([^<]*)/g)].map(([, text]) => text).join("");
  expect(title).toContain("Neu wort");
  // Wo im Titel der Cursor nach dem Kommentar steht, entscheidet die Engine; es fehlt kein Zeichen.
  expect(title.replace("Neu wort", "")).toContain("Lagerverwaltung");
});

for (const { way, leave } of [
  {
    way: "a menu",
    leave: async (page: Page) => {
      await menuTitle(page, "Format").click();
      await page.keyboard.press("Escape");
    },
  },
  {
    way: "a dialog",
    leave: async (page: Page) => {
      await menuTitle(page, "Hilfe").click();
      await page.getByRole("menuitem", { name: /^Über/ }).click();
      await expect(page.getByRole("dialog")).toBeVisible();
      await page.keyboard.press("Escape");
    },
  },
  {
    way: "the colours",
    leave: async (page: Page) => {
      await tool(page, "Füllfarbe").click();
      await page.keyboard.press("Escape");
    },
  },
])
  test(`Escape from ${way} leads back into the formula bar of a cell being typed`, async ({
    page,
  }, testInfo) => {
    await open(page, testInfo, "preise.xlsx");
    await goTo(page, "H30");
    await formulaBar(page).click();
    await page.keyboard.type("Anfang");
    await leave(page);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe("IFRAME");
    await page.keyboard.type("Ende");
    await page.keyboard.press("Enter");
    await goTo(page, "H30");
    await expect(formulaBar(page)).toHaveValue("AnfangEnde");
  });
