import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { xlsx } from "@schreibzeug/ooxml";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  collectErrors,
  createFile,
  credentialsFor,
  expectEditorReady,
  openDocument,
  openFileId,
  openOwnFolder,
  save,
  signIn,
  storedDocx,
} from "./app";
import { formulaBar, goTo, nameBox } from "./sheet";
import { test } from "./test";

/**
 * Wohin getippt wird, nachdem die Leiste der Tabelle benutzt wurde (#399): Ist die Bearbeitung einer Zelle zu Ende
 * oder eine andere Zelle angeklickt, geht die nächste Eingabe in die ausgewählte Zelle.
 */

/** Mitten in Zellen einer neuen Tabelle bei 100 %, im Frame; am Rand trifft jeder Browser eine andere. */
const CELLS = { E14: { x: 290, y: 310 }, H19: { x: 480, y: 410 } } as const;

/** Eine leere Tabelle mit Blattschutz, in der nur H19 frei ist (ISO/IEC 29500-1, 18.3.1.85 und 18.8.33). */
const lockedSheet = (): Uint8Array => {
  const parts = unzipSync(xlsx([{ name: "Gesperrt", rows: [] }]));
  const edit = (name: string, from: RegExp, to: string) => {
    const xml = strFromU8(parts[name] ?? new Uint8Array());
    if (!from.test(xml)) throw new Error(`${name} has no ${from}`);
    return { [name]: strToU8(xml.replace(from, to)) };
  };
  return zipSync({
    ...parts,
    ...edit(
      "xl/styles.xml",
      /<cellXfs count="6">([\s\S]*)<\/cellXfs>/,
      '<cellXfs count="7">$1<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyProtection="1"><protection locked="0"/></xf></cellXfs>',
    ),
    ...edit(
      "xl/worksheets/sheet1.xml",
      /<sheetData>[\s\S]*<\/sheetData>/,
      '<sheetData><row r="19"><c r="H19" s="6"/></row></sheetData><sheetProtection sheet="1"/>',
    ),
  });
};

const openSheet = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Leiste");
  await expectEditorReady(page, errors);
};

const clickCell = (page: Page, cell: keyof typeof CELLS) =>
  page.getByTestId("engine-frame").click({ position: CELLS[cell] });

/** Das Element im Frame, an das die Tasten gehen. */
const focused = (page: Page) =>
  formulaBar(page).evaluate((bar) =>
    bar.ownerDocument.hasFocus() ? bar.ownerDocument.activeElement?.id : null,
  );

const typeLine = async (page: Page, text: string) => {
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
};

/** Was in den Zellen steht, gelesen, wenn alles getippt ist. */
const expectCells = async (page: Page, cells: Record<string, string>, timeout = 15_000) => {
  for (const [reference, value] of Object.entries(cells)) {
    // Erst woandershin: Ein Sprung auf die ausgewählte Zelle ließe stehen, was nur in der Leiste steht.
    await goTo(page, "A1");
    await expect(formulaBar(page)).toHaveValue("");
    await goTo(page, reference);
    await expect(formulaBar(page), reference).toHaveValue(value, { timeout });
  }
};

/** Was die gespeicherte Datei in den Zellen des ersten Blatts hat: Formel oder Text. */
const storedCells = async (page: Page): Promise<Record<string, string>> => {
  await save(page);
  const parts = unzipSync(await storedDocx(page, openFileId(page)));
  const xml = (name: string) => strFromU8(parts[name] ?? new Uint8Array());
  const strings = [...xml("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map(([, si = ""]) =>
    [...si.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map(([, text]) => text).join(""),
  );
  const cells = [
    ...xml("xl/worksheets/sheet1.xml").matchAll(/<c r="([A-Z]+\d+)"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g),
  ];
  return Object.fromEntries(
    cells.flatMap(([, reference = "", attributes = "", inner = ""]) => {
      const formula = inner.match(/<f[^>]*>([^<]*)<\/f>/)?.[1];
      const value = inner.match(/<v>([^<]*)<\/v>/)?.[1];
      if (formula !== undefined) return [[reference, `=${formula}`]];
      if (value === undefined) return [];
      return [[reference, attributes.includes('t="s"') ? (strings[Number(value)] ?? "") : value]];
    }),
  );
};

test("a click on a cell after one into the formula bar leads the typing into the cell", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await clickCell(page, "H19");
  await expect(nameBox(page)).toHaveValue("H19");
  await typeLine(page, "Test");
  await expectCells(page, { H19: "Test", E14: "" });
});

test("after Enter in the formula bar the typing goes on in the cell below", async ({ page }, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await typeLine(page, "Hallo");
  await expect(nameBox(page)).toHaveValue("E15");
  await typeLine(page, "Zwei");
  await expect(nameBox(page)).toHaveValue("E16");
  await expectCells(page, { E14: "Hallo", E15: "Zwei" });
});

test("a click on a cell after one into the name box leads the typing into the cell", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await nameBox(page).click();
  await clickCell(page, "E14");
  await typeLine(page, "Test");
  await expect(nameBox(page)).toHaveValue("E15");
  await expectCells(page, { E14: "Test" });
});

test("after Escape and Tab in the formula bar the typing goes into the selected cell", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await page.keyboard.type("verworfen");
  await page.keyboard.press("Escape");
  await typeLine(page, "Eins");
  await clickCell(page, "H19");
  await formulaBar(page).click();
  await page.keyboard.type("Zwei");
  await page.keyboard.press("Tab");
  await expect(nameBox(page)).toHaveValue("I19");
  await typeLine(page, "Drei");
  await expectCells(page, { E14: "Eins", H19: "Zwei", I19: "Drei" });
});

test("the formula bar opens again with a second click, and keeps the focus while typing", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await page.keyboard.type("Hallo");
  await expect(formulaBar(page)).toHaveValue("Hallo");
  expect(await focused(page)).toBe("ce-cell-content");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("-");
  await formulaBar(page).click();
  await page.keyboard.press("End");
  expect(await focused(page)).toBe("ce-cell-content");
  await typeLine(page, "!");
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await page.keyboard.press("End");
  await typeLine(page, "?");
  await expectCells(page, { E14: "Hall-o!?" });
});

test("a cell clicked into a formula in the formula bar joins it, and the next entry gets its cell", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await page.keyboard.type("=1+");
  await clickCell(page, "H19");
  await expect(formulaBar(page)).toHaveValue("=1+H19");
  expect(await focused(page)).toBe("ce-cell-content");
  await typeLine(page, "+2");
  await typeLine(page, "Danach");
  await expectCells(page, { E14: "=1+H19+2", E15: "Danach" });
});

test("on another sheet the typing goes into the cell clicked there", async ({ page }, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await page.keyboard.type("Hallo");
  await page.getByRole("button", { name: "Blatt hinzufügen" }).click();
  await expect(page.getByRole("tab", { name: "Tabelle2" })).toHaveAttribute("aria-selected", "true");
  await clickCell(page, "H19");
  await typeLine(page, "Zwei");
  await expectCells(page, { H19: "Zwei" });
  await page.getByRole("tab", { name: "Tabelle1" }).click();
  await expectCells(page, { E14: "Hallo", H19: "" });
});

test("a click into the edited cell itself goes on with the typing there", async ({ page }, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await page.keyboard.type("Hallo");
  await clickCell(page, "E14");
  await expect.poll(() => focused(page)).not.toBe("ce-cell-content");
  await page.keyboard.press("End");
  await typeLine(page, " Welt");
  await typeLine(page, "Zwei");
  await expectCells(page, { E14: "Hallo Welt", E15: "Zwei" });
});

test("someone who may only look moves on with the arrow keys after a click on a cell", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  const fileId = openFileId(page);
  const saved = await page.request.get(`/api/files/${fileId}/content`);
  expect((await page.request.put(`/api/files/${fileId}/content`, { data: await saved.body() })).ok()).toBe(
    true,
  );
  const errors = collectErrors(page);
  await page.goto(`/edit/${fileId}?version=1`);
  await expect(page.getByRole("region", { name: "Ältere Version" })).toBeVisible();
  await expectEditorReady(page, errors);
  for (const field of [formulaBar(page), nameBox(page)]) {
    await field.click();
    await clickCell(page, "E14");
    await expect(nameBox(page)).toHaveValue("E14");
    await page.keyboard.press("ArrowDown");
    await expect(nameBox(page)).toHaveValue("E15");
    await clickCell(page, "H19");
  }
});

test("a reference typed in the name box takes over what was typed in the formula bar", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await page.keyboard.type("ab");
  await nameBox(page).click();
  await nameBox(page).fill("H19");
  await page.keyboard.press("Enter");
  await expect(nameBox(page)).toHaveValue("H19");
  await typeLine(page, "Test");
  await expectCells(page, { E14: "ab", H19: "Test" });
});

for (const { way, leave } of [
  { way: "with a click", leave: (page: Page) => clickCell(page, "H19") },
  { way: "through the name box", leave: (page: Page) => goTo(page, "H19") },
]) {
  test(`after a click into the bar on a locked cell, left ${way}, the next cell takes the whole text`, async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await page.getByTestId("upload-input").setInputFiles({
      name: "gesperrt.xlsx",
      mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      buffer: Buffer.from(lockedSheet()),
    });
    await openDocument(page, "gesperrt.xlsx", errors);
    await clickCell(page, "E14");
    await formulaBar(page).click();
    // Nichts zu bearbeiten: Der Fokus geht gleich zurück, die Pfeiltasten gehen weiter.
    await expect.poll(() => focused(page)).not.toBe("ce-cell-content");
    await page.keyboard.press("ArrowDown");
    await expect(nameBox(page)).toHaveValue("E15");
    await leave(page);
    await expect(nameBox(page)).toHaveValue("H19");
    await typeLine(page, "Test");
    await expectCells(page, { H19: "Test" });
  });
}

test("a formula that does not hold stays in the formula bar when the name box is used", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await page.keyboard.type("=1+)");
  await nameBox(page).click();
  await nameBox(page).fill("H19");
  await page.keyboard.press("Enter");
  expect(await focused(page)).toBe("ce-cell-content");
  await expect(formulaBar(page)).toHaveValue("=1+)");
  await page.keyboard.press("End");
  await page.keyboard.press("Backspace");
  await typeLine(page, "2");
  await expectCells(page, { E14: "=1+2", H19: "" });
});

test("a formula that does not hold goes on in the formula bar after a click on another cell", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await page.keyboard.type("=1)");
  await clickCell(page, "H19");
  await page.keyboard.press("End");
  await page.keyboard.press("Backspace");
  await typeLine(page, "+2");
  await typeLine(page, "Danach");
  expect(await storedCells(page)).toEqual({ E14: "=1+2", E15: "Danach" });
});

test("a mistyped reference in the name box does not cost what was typed into the cell", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await page.keyboard.type("ab");
  await nameBox(page).click();
  await nameBox(page).fill("H19x!");
  await page.keyboard.press("Enter");
  // Der Bezug wartet markiert auf den nächsten Versuch.
  await page.keyboard.type("H19");
  await page.keyboard.press("Enter");
  await expect(nameBox(page)).toHaveValue("H19");
  await typeLine(page, "cd");
  expect(await storedCells(page)).toEqual({ E14: "ab", H19: "cd" });
});

test("a new name typed in the name box leads the typing back into the cell", async ({ page }, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await nameBox(page).fill("Umsatz");
  await page.keyboard.press("Enter");
  await typeLine(page, "42");
  expect(await storedCells(page)).toEqual({ E14: "42" });
});

test("a name of this sheet only leads the typing into its cell on another sheet", async ({
  page,
}, testInfo) => {
  const parts = unzipSync(
    xlsx([
      { name: "Eins", rows: [] },
      { name: "Zwei", rows: [] },
    ]),
  );
  const workbook = strFromU8(parts["xl/workbook.xml"] ?? new Uint8Array());
  // ISO/IEC 29500-1, 18.2.5: localSheetId beschränkt den Namen auf ein Blatt.
  const names =
    '<definedNames><definedName name="Lokal" localSheetId="0">Zwei!$C$5</definedName></definedNames>';
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await page.getByTestId("upload-input").setInputFiles({
    name: "namen.xlsx",
    mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(
      zipSync({ ...parts, "xl/workbook.xml": strToU8(workbook.replace("</sheets>", `</sheets>${names}`)) }),
    ),
  });
  await openDocument(page, "namen.xlsx", errors);
  await clickCell(page, "E14");
  await nameBox(page).fill("Lokal");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab", { name: "Zwei" })).toHaveAttribute("aria-selected", "true");
  await typeLine(page, "Test");
  await expectCells(page, { C5: "Test" });
});

test("a spreadsheet opens without an error in the page", async ({ page }, testInfo) => {
  const thrown: string[] = [];
  page.on("pageerror", (error) => thrown.push(error.message));
  await openSheet(page, testInfo);
  expect(thrown).toEqual([]);
});

test("after a menu closed with Escape the typing goes on in the formula bar", async ({ page }, testInfo) => {
  await openSheet(page, testInfo);
  await clickCell(page, "E14");
  await formulaBar(page).click();
  await page.keyboard.type("Hallo");
  await page.getByRole("menubar").getByRole("menuitem", { name: "Einfügen", exact: true }).click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu", { name: "Einfügen" })).toHaveCount(0);
  await expect.poll(() => focused(page)).toBeTruthy();
  await typeLine(page, " Welt");
  expect(await storedCells(page)).toEqual({ E14: "Hallo Welt" });
});

test("the focus ring leaves the bar once the typing goes on in the sheet", async ({ page }, testInfo) => {
  await openSheet(page, testInfo);
  const expectRing = async (field: Locator, style: "solid" | "none") =>
    expect(field).toHaveCSS("outline-style", style);
  for (const field of [nameBox(page), formulaBar(page)]) {
    await field.click();
    await expectRing(field, "solid");
    await clickCell(page, "E14");
    await expectRing(field, "none");
    await typeLine(page, "Hallo");
    await expectRing(field, "none");
  }
  await formulaBar(page).click();
  await typeLine(page, "Zwei");
  await expectRing(formulaBar(page), "none");
  expect(await storedCells(page)).toEqual({ E14: "Hallo", E15: "Zwei" });
});

test("two people use the formula bar of one spreadsheet, and each entry stays", async ({
  page,
  browser,
}, testInfo) => {
  await openSheet(page, testInfo);
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 }, locale: "de-DE" });
  const ben = await context.newPage();
  await signIn(ben, credentialsFor(testInfo));
  const errors = collectErrors(ben);
  await ben.goto(page.url());
  await expectEditorReady(ben, errors);
  // Zu zweit wartet die Engine vor dem Übernehmen auf die Sperre der Zelle.
  for (const [who, cell, name, below] of [
    [page, "E14", "Anna", "E20"],
    [ben, "H19", "Ben", "H25"],
  ] as const) {
    await who.bringToFront();
    await clickCell(who, cell);
    await formulaBar(who).click();
    await typeLine(who, `${name} 1`);
    await typeLine(who, `${name} 2`);
    // Auch aus einer offenen Bearbeitung über den Zellbezug.
    await formulaBar(who).click();
    await who.keyboard.type(`${name} 3`);
    await goTo(who, below);
    await typeLine(who, `${name} 4`);
  }
  const cells = {
    E14: "Anna 1",
    E15: "Anna 2",
    E16: "Anna 3",
    E20: "Anna 4",
    H19: "Ben 1",
    H20: "Ben 2",
    H21: "Ben 3",
    H25: "Ben 4",
  };
  for (const who of [page, ben]) {
    await who.bringToFront();
    await expect(async () => expectCells(who, cells, 1_000)).toPass({ timeout: 45_000 });
  }
  await context.close();
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });

  test("no field has the focus once the bar is done, so the keyboard on the screen closes", async ({
    page,
  }, testInfo) => {
    await openSheet(page, testInfo);
    const tapCell = () => page.getByTestId("engine-frame").tap({ position: { x: 200, y: 200 } });
    /** Ein Feld mit Fokus hält die Bildschirmtastatur offen. */
    const fieldWithFocus = () =>
      formulaBar(page).evaluate((bar) => {
        const active = bar.ownerDocument.activeElement;
        return active?.matches("input, textarea, [contenteditable=true]") ? active.id : null;
      });
    for (const key of ["Enter", "Escape"]) {
      await formulaBar(page).tap();
      await expect.poll(fieldWithFocus).toBe("ce-cell-content");
      await page.keyboard.type("Hallo");
      await page.keyboard.press(key);
      await expect.poll(fieldWithFocus, key).toBeNull();
    }
    for (const field of [formulaBar(page), nameBox(page)]) {
      await field.tap();
      await expect.poll(fieldWithFocus).not.toBeNull();
      await tapCell();
      await expect.poll(fieldWithFocus).toBeNull();
    }
  });

  test("a cell tapped into a formula in the formula bar joins it, and the typing goes on", async ({
    page,
  }, testInfo) => {
    await openSheet(page, testInfo);
    const tap = (y: number) => page.getByTestId("engine-frame").tap({ position: { x: 200, y } });
    await tap(300);
    await expect(nameBox(page)).toHaveValue("C14");
    await formulaBar(page).tap();
    await page.keyboard.type("=1+");
    await tap(200);
    await expect(formulaBar(page)).toHaveValue("=1+C8");
    await typeLine(page, "+2");
    expect(await storedCells(page)).toEqual({ C14: "=1+C8+2" });
  });
});
