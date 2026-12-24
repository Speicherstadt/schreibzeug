import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openDocument, openOwnFolder, upload } from "./app";
import { changedPixels, shareOfFirstColour } from "./pixels";
import { goTo } from "./sheet";

/**
 * Mit erzwungenen Farben (Kontrastmodus des Systems) ersetzt der Browser jede Hintergrundfarbe (#349): Was
 * gewählt, gedrückt oder offen ist, muss man trotzdem sehen, und in der Farbauswahl die Farben.
 */

const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);

/** Was man von einem Element sieht, ohne die Schriftstärke: Fläche, Schriftfarbe, Umriss. */
const paintOf = (element: Locator) =>
  element.first().evaluate((node) => {
    const probe = document.body.appendChild(document.createElement("i"));
    probe.style.cssText = "forced-color-adjust: none; background: Canvas";
    const canvas = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const { backgroundColor, color, outlineStyle, outlineWidth } = getComputedStyle(node);
    return {
      // Eine durchsichtige Fläche zeigt den Hintergrund.
      surface: /^rgba.*, 0\)$/.test(backgroundColor) ? canvas : backgroundColor,
      color,
      outline: outlineStyle === "none" ? "" : outlineWidth,
    };
  });

/** In beiden Farbschemas ist das Gewählte vom anderen zu unterscheiden. */
const expectTold = async (page: Page, chosen: Locator, other: Locator) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, forcedColors: "active" });
    await page.mouse.move(0, 0);
    await expect
      .poll(async () => (await paintOf(chosen)).surface !== (await paintOf(other)).surface, colorScheme)
      .toBe(true);
    const { surface, color } = await paintOf(chosen);
    expect(color, colorScheme).not.toBe(surface);
  }
};

/** Der Tastaturfokus auf Gewähltem hebt sich deutlich ab, mindestens über die Länge des halben Umfangs. */
const expectFocusSeen = async (page: Page, chosen: Locator) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, forcedColors: "active" });
    await page.mouse.move(0, 0);
    const box = await chosen.boundingBox();
    if (!box) throw new Error("Das Gewählte ist nicht zu sehen.");
    const clip = { x: box.x - 6, y: box.y - 6, width: box.width + 12, height: box.height + 12 };
    const before = await page.screenshot({ clip, animations: "disabled" });
    await chosen.focus();
    // Erst nach einer Taste gilt der Fokus als Tastaturfokus.
    await page.keyboard.press("Shift");
    await expect.poll(() => chosen.evaluate((node) => node.matches(":focus-visible"))).toBe(true);
    const after = await page.screenshot({ clip, animations: "disabled" });
    await chosen.blur();
    expect
      .soft(await changedPixels(page, before, after), colorScheme)
      .toBeGreaterThanOrEqual(Math.round(box.width + box.height));
  }
};

const newFile = async (
  page: Page,
  testInfo: Parameters<typeof openOwnFolder>[1],
  kind: "Dokument" | "Tabelle",
) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, kind, "Neu");
  await expectEditorReady(page, errors);
};

test("a pressed button and the open menu can be told", async ({ page }, testInfo) => {
  await newFile(page, testInfo, "Dokument");
  const bold = page.getByRole("button", { name: "Fett", exact: true });
  await bold.click();
  await expect(bold).toHaveAttribute("aria-pressed", "true");
  await expectTold(page, bold, page.getByRole("button", { name: "Kursiv", exact: true }));
  const bar = page.getByRole("menubar");
  await bar.getByRole("menuitem", { name: "Datei", exact: true }).click();
  await expectTold(
    page,
    bar.getByRole("menuitem", { name: "Datei", exact: true }),
    bar.getByRole("menuitem", { name: "Bearbeiten", exact: true }),
  );
});

test("the colours of the palette stay, with the chosen one marked", async ({ page }, testInfo) => {
  await newFile(page, testInfo, "Dokument");
  const open = page.getByRole("button", { name: "Schriftfarbe", exact: true });
  await open.click();
  const swatches = page.getByRole("group", { name: "Schriftfarben" }).locator("button[title]");
  const colours = () =>
    swatches.evaluateAll((all) => [...new Set(all.map((each) => getComputedStyle(each).backgroundColor))]);
  const before = await colours();
  expect(before.length).toBe(await swatches.count());
  await swatches.nth(1).click();
  await open.click();
  await page.emulateMedia({ forcedColors: "active" });
  await expect.poll(colours).toEqual(before);
  expect((await paintOf(swatches.nth(1))).outline).toBe("2px");
  expect((await paintOf(swatches.nth(2))).outline).toBe("");
  // Auch eine Farbe wie der Hintergrund hat eine Grenze.
  await expect(swatches.nth(2)).toHaveCSS("border-top-width", "1px");
  // Der Strich unter dem Knopf zeigt die Farbe, die gerade gilt.
  await expect(open.locator("span")).toHaveCSS("background-color", before[1] ?? "");
});

test("the keyboard focus on the chosen colour can be seen", async ({ page }, testInfo) => {
  await newFile(page, testInfo, "Dokument");
  const open = page.getByRole("button", { name: "Schriftfarbe", exact: true });
  const colour = page.getByRole("group", { name: "Schriftfarben" }).getByRole("button", { name: "Gelb" });
  await open.click();
  await colour.click();
  await open.click();
  await expect(colour).toHaveAttribute("aria-pressed", "true");
  await expectFocusSeen(page, colour);
});

test("the automatic colour can be seen in the palette and under its button", async ({ page }, testInfo) => {
  await newFile(page, testInfo, "Dokument");
  const open = page.getByRole("button", { name: "Schriftfarbe", exact: true });
  await open.click();
  const field = page.getByRole("button", { name: "Automatisch", exact: true }).locator("span");
  const bar = open.locator("span");
  for (const [colorScheme, canvasText] of [
    ["light", "rgb(0, 0, 0)"],
    ["dark", "rgb(255, 255, 255)"],
  ] as const) {
    await page.emulateMedia({ colorScheme, forcedColors: "active" });
    await expect(field, colorScheme).toHaveCSS("background-color", canvasText);
    await expect(bar, colorScheme).toHaveCSS("background-color", canvasText);
    // Auch ein Strich in der Farbe des Hintergrunds hat eine Grenze.
    expect((await paintOf(bar)).outline, colorScheme).toBe("1px");
  }
});

test("the sheet in view can be told, without a plate behind its name", async ({ page }, testInfo) => {
  await newFile(page, testInfo, "Tabelle");
  await page.getByRole("button", { name: "Blatt hinzufügen" }).click();
  await expect(page.getByRole("tab")).toHaveCount(2);
  await expectTold(
    page,
    page.getByRole("tab", { selected: true }),
    page.getByRole("tab", { selected: false }),
  );
  // Ohne `forced-color-adjust: none` legte der Browser eine eigene Fläche hinter die Schrift: Hier zählen die
  // Bildpunkte, die berechneten Farben zeigen es nicht.
  const box = await page.getByRole("tab", { selected: true }).boundingBox();
  if (!box) throw new Error("Der Blattreiter ist nicht zu sehen.");
  const text = { x: box.x + 6, y: box.y + box.height / 2 - 6, width: box.width - 12, height: 12 };
  const share = await shareOfFirstColour(page, await page.screenshot({ clip: text, animations: "disabled" }));
  expect(share).toBeGreaterThan(0.4);
});

test("the keyboard focus on the sheet in view can be seen", async ({ page }, testInfo) => {
  await newFile(page, testInfo, "Tabelle");
  await expectFocusSeen(page, page.getByRole("tab", { selected: true }));
});

test("the view of a note can be told", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Zettel");
  const view = page.getByRole("group", { name: "Ansicht" });
  await expectTold(
    page,
    view.getByRole("button", { name: "Live" }),
    view.getByRole("button", { name: "Quelltext" }),
  );
});

test("the keyboard focus on the chosen view of a note can be seen", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Zettel");
  await expectFocusSeen(
    page,
    page.getByRole("group", { name: "Ansicht" }).getByRole("button", { name: "Live" }),
  );
});

test("the chosen template can be told, its description included", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await page.getByRole("button", { name: "Neu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Aus Vorlage …" }).click();
  const card = (name: RegExp) => page.locator("label").filter({ has: page.getByRole("radio", { name }) });
  await page.getByRole("radio", { name: /^Rechnung/ }).check({ force: true });
  await expectTold(page, card(/^Rechnung/), card(/^Brief/));
  // Was in der Karte steht, hat ihre Schriftfarbe und keine eigene Fläche.
  const { color } = await paintOf(card(/^Rechnung/));
  const inside = card(/^Rechnung/).locator("span");
  for (const each of await inside.all()) {
    await expect(each).toHaveCSS("color", color);
    await expect(each).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  }
});

test("the comment at the cursor can be told", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, testFile("hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", errors);
  await page.getByRole("button", { name: "Alles auswählen" }).click();
  await page.getByRole("button", { name: "Kommentar hinzufügen" }).click();
  await page.getByRole("textbox", { name: "Kommentar zur Auswahl" }).fill("Bitte prüfen");
  await page.getByRole("button", { name: "Kommentieren", exact: true }).click();
  const card = page.getByRole("article", { name: "Kommentar von Anna Berger" });
  // Ein Klick in die erste Zeile des kommentierten Texts.
  await page.getByTestId("engine-frame").click({ position: { x: 240, y: 160 } });
  await expect(card).toHaveAttribute("data-active", "true");
  expect((await paintOf(card)).outline).toBe("");
  await page.emulateMedia({ forcedColors: "active" });
  await expect.poll(async () => (await paintOf(card)).outline).toBe("2px");
});

test("the sort order of a column can be told, in forced colours and without", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, testFile("preise.xlsx"), "preise.xlsx");
  await openDocument(page, "preise.xlsx", errors);
  await goTo(page, "A1");
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Filter" });
  // Der Knopf in der Kopfzelle A1; die Engine zeichnet ihn erst etwas nach dem Einschalten (spreadsheet.spec.ts).
  const openFilter = () =>
    expect(async () => {
      await page.getByTestId("engine-frame").click({ position: { x: 170, y: 62 } });
      await expect(dialog).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 15_000 });
  await openFilter();
  await dialog.locator("button[aria-pressed]").first().click();
  await openFilter();
  const chosen = dialog.locator('button[aria-pressed="true"]');
  const other = dialog.locator('button[aria-pressed="false"]');
  await expect(chosen).toHaveCount(1);
  expect((await paintOf(chosen)).surface).not.toBe((await paintOf(other)).surface);
  await expectTold(page, chosen, other);
});

test("the main buttons of the desktop app's start page have an edge, only in forced colours", async ({
  page,
}) => {
  const desktop = join(import.meta.dirname, "../apps/desktop");
  const read = (name: string) => readFileSync(join(desktop, name), "utf8");
  // Ohne ihr Skript: Es braucht die Desktop-App. Hier zählt nur das Aussehen.
  await page.setContent(read("index.html").replace(/<(link|script)[^>]*>(<\/script>)?/g, ""));
  await page.addStyleTag({ content: read("src/start.css") });
  await page.locator("#local").evaluate((section) => section.removeAttribute("hidden"));
  for (const name of ["Open", "Connect"]) {
    await page.emulateMedia({ forcedColors: "none" });
    const button = page.getByRole("button", { name, exact: true });
    // Auch ein durchsichtiger Rand verschöbe hier etwas: „Open“ teilt sich die Zeile mit „Change folder…“.
    await expect(button).toHaveCSS("border-top-width", "0px");
    await expect(button).toHaveCSS("height", "36px");
    await page.emulateMedia({ forcedColors: "active" });
    await expect(button).toHaveCSS("border-top-width", "1px");
    await expect(button).toHaveCSS("height", "36px");
    const [edge, surface] = await button.evaluate((node) => {
      const { borderTopColor, backgroundColor } = getComputedStyle(node);
      return [borderTopColor, backgroundColor];
    });
    expect(edge, name).not.toBe(surface);
  }
});
