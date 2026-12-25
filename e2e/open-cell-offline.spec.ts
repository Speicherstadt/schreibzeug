import { readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Page, type TestInfo } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expectEditorReady, openDocument, openFileId, openOwnFolder, save, storedDocx, upload } from "./app";
import { cuttableConnection } from "./connection";
import { secondPerson, shareWith } from "./share";
import { formulaBar, goTo, nameBox } from "./sheet";
import { test } from "./test";

const preise = join(import.meta.dirname, "../test-files/preise.xlsx");

const openPreise = async (page: Page, testInfo: TestInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, preise, "preise.xlsx");
  await openDocument(page, "preise.xlsx", []);
};

const places = {
  "the formula bar": async (page: Page) => {
    await formulaBar(page).click();
    await page.keyboard.press("End");
  },
  "the cell": (page: Page) => page.keyboard.press("F2"),
};
const ends = {
  Enter: (page: Page) => page.keyboard.press("Enter"),
  Tab: (page: Page) => page.keyboard.press("Tab"),
  "a click on another cell": (page: Page) =>
    page.getByTestId("engine-frame").click({ position: { x: 400, y: 400 } }),
  "a click on another sheet": (page: Page) => page.getByRole("tab", { name: "Notizen" }).click(),
};

/** A1 mit angehängtem „eins“ offen, dann ist die Verbindung weg. */
const cutWhileTyping = async (page: Page, testInfo: TestInfo, open: (page: Page) => Promise<void>) => {
  const connection = await cuttableConnection(page);
  await openPreise(page, testInfo);
  await goTo(page, "A1");
  await open(page);
  await page.keyboard.type("eins");
  await expect(formulaBar(page)).toHaveValue("Artikeleins");
  await connection.cut();
  return connection;
};

for (const [place, open] of Object.entries(places)) {
  for (const [what, end] of Object.entries(ends))
    test(`${what} without a connection keeps what was typed in ${place}`, async ({ page }, testInfo) => {
      const connection = await cutWhileTyping(page, testInfo, open);
      await end(page);
      await expect(formulaBar(page)).toHaveValue("Artikeleins");
      await connection.restore();
      await goTo(page, "A1");
      await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");
      await expect(formulaBar(page)).toHaveValue("Artikeleins", { timeout: 4_000 });
    });

  test(`Escape without a connection still drops what was typed in ${place}`, async ({ page }, testInfo) => {
    const connection = await cutWhileTyping(page, testInfo, open);
    await page.keyboard.press("Escape");
    await expect(formulaBar(page)).toHaveValue("Artikel");
    await connection.restore();
    await expect(formulaBar(page)).toHaveValue("Artikel");
  });

  test(`once the connection is back, Enter and Tab have moved on from ${place}`, async ({
    page,
  }, testInfo) => {
    const connection = await cutWhileTyping(page, testInfo, open);
    await page.keyboard.press("Enter");
    // Eine Umschalttaste allein ist kein Weiterschreiben.
    await page.keyboard.press("Control");
    await connection.restore();
    await expect(nameBox(page)).toHaveValue("A2");
    await page.keyboard.type("zwei");
    await connection.cut();
    await page.keyboard.press("Tab");
    // Tab bleibt in der Tabelle, statt den Fokus auf die Seite zu setzen.
    await expect(page.getByTestId("engine-frame")).toBeFocused();
    await connection.restore();
    await expect(nameBox(page)).toHaveValue("B2");
    await page.keyboard.type("drei");
    await page.keyboard.press("Enter");
    for (const [cell, text] of [
      ["A1", "Artikeleins"],
      ["A2", "zwei"],
      ["B2", "drei"],
    ] as const) {
      await goTo(page, cell);
      await expect(formulaBar(page)).toHaveValue(text);
    }
  });

  test(`after a click elsewhere, typing goes on in the open cell and overwrites nothing, in ${place}`, async ({
    page,
  }, testInfo) => {
    const connection = await cutWhileTyping(page, testInfo, open);
    await ends["a click on another cell"](page);
    await connection.restore();
    await page.keyboard.type("zwei");
    await page.keyboard.press("Enter");
    await goTo(page, "A1");
    await expect(formulaBar(page)).toHaveValue("Artikeleinszwei");
  });

  test(`typing on after Enter without a connection does not overwrite what was typed in ${place}`, async ({
    page,
  }, testInfo) => {
    const connection = await cutWhileTyping(page, testInfo, open);
    await page.keyboard.press("Enter");
    // In der Zelle selbst nimmt die Engine ohne Verbindung keine Zeichen an, in der Leiste schon.
    await page.keyboard.type("zwei");
    const text = await formulaBar(page).inputValue();
    expect(text).toMatch(/^Artikeleins(zwei)?$/);
    await connection.restore();
    await page.keyboard.type("drei");
    await page.keyboard.press("Enter");
    await goTo(page, "A1");
    await expect(formulaBar(page)).toHaveValue(`${text}drei`);
  });
}

// „漢字“: Die Schrift dafür lädt die Engine erst, wenn sie den Text liest.
for (const text of ["eins", "漢字"])
  test(`Enter keeps “${text}”, typed in the formula bar only without a connection`, async ({
    page,
  }, testInfo) => {
    const connection = await cuttableConnection(page);
    await openPreise(page, testInfo);
    await goTo(page, "A1");
    await places["the formula bar"](page);
    await connection.cut();
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
    await expect(formulaBar(page)).toHaveValue(`Artikel${text}`);
    await connection.restore();
    await expect(nameBox(page)).toHaveValue("A2");
    await goTo(page, "A1");
    await expect(formulaBar(page)).toHaveValue(`Artikel${text}`);
  });

/** Ein Klick in die offene Zelle A1 selbst, oder in die Leiste. */
const clicksIntoEntry = {
  "the formula bar": (page: Page) => formulaBar(page).click(),
  "the cell": (page: Page) => page.getByTestId("engine-frame").click({ position: { x: 50, y: 61 } }),
};

for (const [place, click] of Object.entries(clicksIntoEntry))
  test(`after Enter and a click into ${place} without a connection, typing goes on there`, async ({
    page,
  }, testInfo) => {
    const connection = await cutWhileTyping(page, testInfo, places[place as keyof typeof places]);
    await page.keyboard.press("Enter");
    await click(page);
    await connection.restore();
    await page.keyboard.press("End");
    await page.keyboard.type("zwei");
    await page.keyboard.press("Enter");
    await goTo(page, "A2");
    await expect(formulaBar(page)).toHaveValue("Barcode-Scanner");
    await goTo(page, "A1");
    await expect(formulaBar(page)).toHaveValue("Artikeleinszwei");
  });

/** Hält die Schriften zurück, die die Engine von jetzt an lädt, bis der Test sie freigibt. */
const holdFonts = async (page: Page) => {
  const { promise: released, resolve: release } = Promise.withResolvers<void>();
  const asked = page.waitForRequest(/\/fonts\//);
  await page.route(/\/fonts\//, async (route) => {
    await released;
    await route.continue();
  });
  return { asked, release };
};

test("a second Enter while the font still loads does not lose the text", async ({ page }, testInfo) => {
  const connection = await cuttableConnection(page);
  await openPreise(page, testInfo);
  await goTo(page, "A1");
  await places["the formula bar"](page);
  await connection.cut();
  await page.keyboard.type("漢字");
  await page.keyboard.press("Enter");
  const fonts = await holdFonts(page);
  await connection.restore();
  await fonts.asked;
  await page.keyboard.press("Enter");
  fonts.release();
  await goTo(page, "A1");
  await expect(formulaBar(page)).toHaveValue("Artikel漢字");
  await goTo(page, "A2");
  await expect(formulaBar(page)).toHaveValue("Barcode-Scanner");
});

test("a connection lost while the font still loads does not lose the text", async ({ page }, testInfo) => {
  const connection = await cuttableConnection(page);
  await openPreise(page, testInfo);
  await goTo(page, "A1");
  await places["the formula bar"](page);
  const fonts = await holdFonts(page);
  await page.keyboard.type("漢字");
  await fonts.asked;
  await connection.cut();
  await page.keyboard.press("Enter");
  fonts.release();
  await expect(formulaBar(page)).toHaveValue("Artikel漢字");
  await connection.restore();
  await expect(nameBox(page)).toHaveValue("A2");
  await goTo(page, "A1");
  await expect(formulaBar(page)).toHaveValue("Artikel漢字");
});

/** preise.xlsx, in dem „-Scanner“ in A2 fett ist (ISO/IEC 29500-1, 18.4.4 `r` und 18.8.2 `b`). */
const preiseWithBoldRun = (): Uint8Array => {
  const files = unzipSync(readFileSync(preise));
  const sheet = "xl/worksheets/sheet1.xml";
  const xml = strFromU8(files[sheet] as Uint8Array);
  const bold = xml.replace(
    '<t xml:space="preserve">Barcode-Scanner</t>',
    "<r><t>Barcode</t></r><r><rPr><b/></rPr><t>-Scanner</t></r>",
  );
  expect(bold).not.toBe(xml);
  return zipSync({ ...files, [sheet]: strToU8(bold) });
};

test("a cell only looked at in the formula bar while a font loads keeps its bold part", async ({
  page,
}, testInfo) => {
  const path = testInfo.outputPath("fett.xlsx");
  await writeFile(path, preiseWithBoldRun());
  await openOwnFolder(page, testInfo);
  await upload(page, path, "fett.xlsx");
  await openDocument(page, "fett.xlsx", []);
  const fileId = openFileId(page);
  await goTo(page, "A1");
  await places["the formula bar"](page);
  const fonts = await holdFonts(page);
  await page.keyboard.type("漢字");
  await fonts.asked;
  await page.keyboard.press("Enter");
  // Bis die Schrift da ist, wartet das Enter, und mit ihm alles danach (held-formula-bar.ts).
  await expect(nameBox(page)).toHaveValue("A1");
  fonts.release();
  await expect(nameBox(page)).toHaveValue("A2");
  await places["the formula bar"](page);
  await page.keyboard.press("Enter");
  await expect(nameBox(page)).toHaveValue("A3");
  await goTo(page, "A1");
  await expect(formulaBar(page)).toHaveValue("Artikel漢字");
  await save(page);
  const strings = strFromU8(unzipSync(await storedDocx(page, fileId))["xl/sharedStrings.xml"] as Uint8Array);
  expect(strings).toMatch(/<rPr><b\/>.*?<t[^>]*>-Scanner<\/t>/);
});

test("a click on another sheet leaves the cell once the connection is back", async ({ page }, testInfo) => {
  const connection = await cutWhileTyping(page, testInfo, places["the cell"]);
  await ends["a click on another sheet"](page);
  await connection.restore();
  await ends["a click on another sheet"](page);
  await expect(page.getByRole("tab", { name: "Notizen" })).toHaveAttribute("aria-selected", "true");
  await page.keyboard.type("zwei");
  await page.keyboard.press("Enter");
  await goTo(page, "A1");
  await expect(formulaBar(page)).toHaveValue("zwei");
  await page.getByRole("tab", { name: "Preise" }).click();
  await goTo(page, "A1");
  await expect(formulaBar(page)).toHaveValue("Artikeleins");
});

test("a search without a connection marks its matches and leaves the selection with the open cell", async ({
  page,
}, testInfo) => {
  const connection = await cutWhileTyping(page, testInfo, places["the cell"]);
  await page.keyboard.press("Control+f");
  const input = page.getByRole("search").getByLabel("Suchen", { exact: true });
  await input.fill("Regaletiketten");
  await input.press("Enter");
  await expect(page.getByTestId("search-result")).toHaveText("1 von 1");
  await expect(nameBox(page)).toHaveValue("A1");
  await connection.restore();
  // Jetzt lässt sich die Zelle verlassen, und die Suche springt wie sonst.
  await input.press("Enter");
  await expect(nameBox(page)).toHaveValue("A4");
  await goTo(page, "A1");
  await expect(formulaBar(page)).toHaveValue("Artikeleins");
});

test("after a search without a connection, typing goes on in the open cell", async ({ page }, testInfo) => {
  const connection = await cutWhileTyping(page, testInfo, places["the cell"]);
  await page.keyboard.press("Control+f");
  const input = page.getByRole("search").getByLabel("Suchen", { exact: true });
  await input.fill("Regaletiketten");
  await input.press("Enter");
  await expect(page.getByTestId("search-result")).toHaveText("1 von 1");
  await connection.restore();
  await input.press("Escape");
  await expect(page.getByTestId("engine-frame")).toBeFocused();
  await expect(nameBox(page)).toHaveValue("A1");
  await page.keyboard.type("zwei");
  await page.keyboard.press("Enter");
  await goTo(page, "A1");
  await expect(formulaBar(page)).toHaveValue("Artikeleinszwei");
  await goTo(page, "A4");
  await expect(formulaBar(page)).toHaveValue("Regaletiketten");
});

test("after a search without a connection, “Ersetzen” replaces the marked match once it is back", async ({
  page,
}, testInfo) => {
  const connection = await cutWhileTyping(page, testInfo, places["the cell"]);
  await page.keyboard.press("Control+h");
  const search = page.getByRole("search");
  const input = search.getByLabel("Suchen", { exact: true });
  await input.fill("tiketten");
  await expect(page.getByTestId("search-result")).toHaveText("1 von 2");
  await input.press("Enter");
  await expect(page.getByTestId("search-result")).toHaveText("2 von 2");
  await search.getByLabel("Ersetzen durch").fill("X");
  await connection.restore();
  await search.getByRole("button", { name: "Ersetzen", exact: true }).click();
  await expect(page.getByTestId("search-result")).toHaveText("1 ersetzt");
  for (const [cell, text] of [
    ["A1", "Artikeleins"],
    ["A3", "Etikettendrucker"],
    ["A4", "RegaleX"],
  ] as const) {
    await goTo(page, cell);
    await expect(formulaBar(page)).toHaveValue(text);
  }
});

test("if someone else changed the cell meanwhile, neither entry is lost without a word", async ({
  page,
  browser,
}, testInfo) => {
  const connection = await cuttableConnection(page);
  await openPreise(page, testInfo);
  const ben = await secondPerson(browser, testInfo);
  await shareWith(page, ben.email, "Darf bearbeiten");
  await ben.page.goto(page.url());
  await expectEditorReady(ben.page, []);
  await goTo(page, "A1");
  await places["the formula bar"](page);
  await page.keyboard.type("eins");
  await connection.cut();
  await page.keyboard.press("Enter");

  await goTo(ben.page, "A1");
  await places["the formula bar"](ben.page);
  await ben.page.keyboard.type("Ben");
  await ben.page.keyboard.press("Enter");
  connection.allow();

  // Die Engine setzt die Sitzung nicht fort: Annas Text bleibt bei ihr stehen, und sie erfährt, dass er fehlt.
  await expect(page.getByText(/Die gemeinsame Sitzung ist vorbei/).first()).toBeVisible({ timeout: 40_000 });
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
  await goTo(page, "A1");
  await expect(formulaBar(page)).toHaveValue("Artikeleins");
  await goTo(ben.page, "A1");
  await expect(formulaBar(ben.page)).toHaveValue("ArtikelBen");
  await ben.page.context().close();
});

test("once editing is over for good, an open cell does not hold the sheet", async ({ page }, testInfo) => {
  const connection = await cuttableConnection(page);
  await openPreise(page, testInfo);
  const fileId = openFileId(page);
  await goTo(page, "A1");
  await places["the formula bar"](page);
  await page.keyboard.type("eins");
  await connection.cut();
  const stored = await page.request.put(`/api/files/${fileId}/content`, {
    multipart: {
      file: { name: "preise.xlsx", mimeType: "application/octet-stream", buffer: readFileSync(preise) },
    },
  });
  expect(stored.ok(), await stored.text()).toBe(true);
  connection.allow();
  await expect(formulaBar(page)).not.toBeEditable({ timeout: 40_000 });
  await ends["a click on another sheet"](page);
  await expect(page.getByRole("tab", { name: "Notizen" })).toHaveAttribute("aria-selected", "true");
});

// „漢字“: Die Schrift lädt noch, wenn die Engine auf „nur ansehen“ stellt.
for (const text of ["eins", "漢字"])
  test(`“${text}”, left with Enter, stays in the copy if the session cannot go on`, async ({
    page,
  }, testInfo) => {
    const connection = await cuttableConnection(page);
    await openPreise(page, testInfo);
    const fileId = openFileId(page);
    await goTo(page, "A1");
    await places["the formula bar"](page);
    await connection.cut();
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
    const stored = await page.request.put(`/api/files/${fileId}/content`, {
      multipart: {
        file: { name: "preise.xlsx", mimeType: "application/octet-stream", buffer: readFileSync(preise) },
      },
    });
    expect(stored.ok(), await stored.text()).toBe(true);
    connection.allow();
    await expect(formulaBar(page)).not.toBeEditable({ timeout: 40_000 });
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true");
    await goTo(page, "A1");
    await expect(formulaBar(page)).toHaveValue(`Artikel${text}`);
  });

/** Zieht den senkrechten Rollbalken der Tabelle, ohne in den Text zu klicken. */
const dragScrollbar = async (page: Page) => {
  const box = await page.getByTestId("engine-frame").boundingBox();
  if (!box) throw new Error("no frame");
  const x = box.x + box.width - 7;
  await page.mouse.move(x, box.y + 150);
  await page.mouse.down();
  await page.mouse.move(x, box.y + 300, { steps: 5 });
  await page.mouse.up();
};

test("scrolling after Enter without a connection does not keep the cell from being left", async ({
  page,
}, testInfo) => {
  const connection = await cutWhileTyping(page, testInfo, places["the formula bar"]);
  await page.keyboard.press("Enter");
  await dragScrollbar(page);
  await connection.restore();
  await expect(nameBox(page)).toHaveValue("A2");
  await goTo(page, "A1");
  await expect(formulaBar(page)).toHaveValue("Artikeleins");
});

test("a cell clicked into a formula after Enter without a connection leaves the formula open", async ({
  page,
}, testInfo) => {
  const connection = await cuttableConnection(page);
  await openPreise(page, testInfo);
  await goTo(page, "A6");
  await page.keyboard.type("=B2+");
  await connection.cut();
  await page.keyboard.press("Enter");
  // C2 (Breiten aus test-files/make.ts).
  await page.getByTestId("engine-frame").click({ position: { x: 300, y: 81 } });
  await expect(formulaBar(page)).toHaveValue("=B2+C2");
  await connection.restore();
  await page.keyboard.type("+1");
  await page.keyboard.press("Enter");
  await goTo(page, "A6");
  await expect(formulaBar(page)).toHaveValue("=B2+C2+1");
});

for (const what of ["Enter", "Tab"] as const)
  test(`${what} keeps what was typed in two places of the formula bar without a connection`, async ({
    page,
  }, testInfo) => {
    const connection = await cuttableConnection(page);
    await openPreise(page, testInfo);
    await goTo(page, "A1");
    await places["the formula bar"](page);
    await connection.cut();
    await page.keyboard.press("Home");
    await page.keyboard.type("Neuer ");
    // Rechts vom Text: Die Schreibmarke steht am Ende, ohne eine Taste, mit der die Engine das Getippte abgleicht.
    await formulaBar(page).click();
    await page.keyboard.type("name");
    await expect(formulaBar(page)).toHaveValue("Neuer Artikelname");
    await ends[what](page);
    await expect(formulaBar(page)).toHaveValue("Neuer Artikelname");
    await connection.restore();
    await expect(nameBox(page)).toHaveValue(what === "Enter" ? "A2" : "B1");
    await goTo(page, "A1");
    await expect(formulaBar(page)).toHaveValue("Neuer Artikelname");
  });
