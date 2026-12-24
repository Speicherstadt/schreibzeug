import { expect, type Locator, type Page, test } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openOwnFolder } from "./app";
import { contrast } from "./contrast";
import { openSignDialog } from "./signing";

/**
 * Mit erzwungenen Farben (Kontrastmodus des Systems) ersetzt der Browser Hintergrundfarben (#393): Was man
 * zeichnet, sucht oder überstreicht, muss man trotzdem sehen.
 */

const surfaceOf = (element: Locator) => element.evaluate((node) => getComputedStyle(node).backgroundColor);

/** Die Schriftfarbe am innersten Element, wo die Auszeichnung ihre eigene hat. */
const inkOf = (element: Locator) =>
  element.evaluate((node) => {
    const all = node.querySelectorAll("*");
    return getComputedStyle(all[all.length - 1] ?? node).color;
  });

/** Durchsichtig, gleich von welcher Farbe aus. */
const CLEAR = /^rgba\(.*, 0\)$/;

const inBothSchemes = async (page: Page, check: (scheme: "light" | "dark") => Promise<void>) => {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme, forcedColors: "active" });
    await check(colorScheme);
  }
};

test("the signature pad stays white under its dark ink", async ({ page }, testInfo) => {
  const { dialog } = await openSignDialog(page, testInfo);
  const pad = dialog.getByTestId("signature-pad");
  await inBothSchemes(page, async (scheme) => {
    await expect(pad, scheme).toHaveCSS("background-color", "rgb(255, 255, 255)");
    const ink = await pad.evaluate((node) => {
      const canvas = node as HTMLCanvasElement;
      const image = canvas.getContext("2d")?.getImageData(0, 0, canvas.width, canvas.height);
      if (!image) throw new Error("Kein Bild vom Unterschriftenfeld.");
      // Der erste ganz deckende Bildpunkt des gezeichneten Strichs.
      const alpha = image.data.findIndex((value, index) => index % 4 === 3 && value === 255);
      return `rgb(${image.data.slice(alpha - 3, alpha).join(", ")})`;
    });
    expect(contrast(ink, await surfaceOf(pad)), `${scheme}: ${ink}`).toBeGreaterThanOrEqual(3);
    // Auf einer weißen Seite grenzt nur der Rand das Feld ab.
    await expect(pad, scheme).toHaveCSS(
      "border-top-color",
      scheme === "light" ? "rgb(0, 0, 0)" : "rgb(255, 255, 255)",
    );
  });
});

test("matches in a note can be told from the text, the current one from the others", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Zettel");
  await page.locator(".cm-content").click();
  await page.keyboard.type("Angebot, **Angebot**, `Angebot` und [Angebot](https://example.org)");
  await page.keyboard.press("Home");
  // Markiert man ein Wort, sind seine übrigen Vorkommen hervorgehoben.
  for (let letter = 0; letter < "Angebot".length; letter += 1) await page.keyboard.press("Shift+ArrowRight");
  const same = page.locator(".cm-selectionMatch");
  await expect(same).toHaveCount(3);
  const text = page.locator(".cm-line").first();
  await inBothSchemes(page, async (scheme) => {
    await expect(same.first(), scheme).toHaveCSS("background-color", "rgb(255, 255, 0)");
    for (const match of await same.all()) expect(await inkOf(match), scheme).toBe("rgb(0, 0, 0)");
  });

  await page.keyboard.press("Home");
  await page.keyboard.press("Control+f");
  await page.locator(".cm-search input").first().click();
  await page.keyboard.type("Angebot");
  await page.keyboard.press("Enter");
  const current = page.locator(".cm-searchMatch-selected");
  const others = page.locator(".cm-searchMatch:not(.cm-searchMatch-selected)");
  await expect(current).toHaveCount(1);
  await expect(others).toHaveCount(3);
  await inBothSchemes(page, async (scheme) => {
    await expect(others.first(), scheme).toHaveCSS("background-color", "rgb(255, 255, 0)");
    const surfaces = [await surfaceOf(text), await surfaceOf(others.first()), await surfaceOf(current)];
    expect(new Set(surfaces).size, scheme).toBe(3);
    for (const match of await others.all()) expect(await inkOf(match), scheme).toBe("rgb(0, 0, 0)");
    // Code hat eine eigene Fläche; im dunklen Schema stünde die schwarze Schrift sonst auf Schwarz.
    await expect(page.locator(".cm-searchMatch .cm-md-code"), scheme).toHaveCSS("background-color", CLEAR);
    expect(await inkOf(current), scheme).toBe(scheme === "light" ? "rgb(255, 255, 255)" : "rgb(0, 0, 0)");
  });

  // Was man in einem Treffer markiert, sieht man auch dort.
  await text.click();
  await inBothSchemes(page, async (scheme) => {
    await page.keyboard.press("Home");
    const box = await others.first().boundingBox();
    if (!box) throw new Error("Der Treffer ist nicht zu sehen.");
    // Ein Stück aus den ersten Buchstaben, ohne die Schreibmarke davor und dahinter.
    const clip = { x: box.x + 4, y: box.y + 2, width: 14, height: box.height - 4 };
    const before = await page.screenshot({ clip });
    for (let letter = 0; letter < 4; letter += 1) await page.keyboard.press("Shift+ArrowRight");
    expect((await page.screenshot({ clip })).equals(before), scheme).toBe(false);
  });
});

test("the bullets of a list in a note are visible", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Liste");
  await page.locator(".cm-content").click();
  await page.keyboard.type("- Erstens");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  const bullet = page.locator(".cm-md-bullet");
  await inBothSchemes(page, async (scheme) => {
    await expect(bullet, scheme).toHaveCSS(
      "background-color",
      scheme === "light" ? "rgb(0, 0, 0)" : "rgb(255, 255, 255)",
    );
  });
});

test("the caret can be seen in a match", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Marke");
  await page.locator(".cm-content").click();
  await page.keyboard.type("Ein Angebot");
  await page.keyboard.press("Control+f");
  await page.keyboard.type("Angebot");
  const match = page.locator(".cm-searchMatch");
  await expect(match).toHaveCount(1);
  await page.locator(".cm-line").first().click();
  await page.keyboard.press("Home");
  for (let letter = 0; letter < "Ein Ang".length; letter += 1) await page.keyboard.press("ArrowRight");
  const caret = page.locator(".cm-cursor-primary");
  await inBothSchemes(page, async (scheme) => {
    const { line, edge } = await caret.evaluate((node) => {
      const style = getComputedStyle(node);
      return {
        line: style.borderLeftColor,
        edge: style.outlineStyle === "solid" ? style.outlineColor : null,
      };
    });
    // Der Strich selbst oder sein Umriss hebt sich von der Fläche des Treffers ab.
    const surface = await surfaceOf(match);
    const best = Math.max(...[line, edge ?? line].map((color) => contrast(color, surface)));
    expect(best, `${scheme}: ${line}, ${edge} auf ${surface}`).toBeGreaterThanOrEqual(3);
  });
});

test("the bullet of a nested list stays visible inside a match", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Notiz (Markdown)", "Verschachtelt");
  await page.locator(".cm-content").click();
  await page.keyboard.insertText("- eins\n  - zwei\n\nEnde");
  await page.keyboard.press("Control+f");
  // Der Treffer beginnt vor dem Punkt, in der Einrückung.
  await page.keyboard.type("  - zwei");
  const visible = async (match: Locator) => {
    const bullet = match.locator(".cm-md-bullet");
    await expect(bullet).toHaveCount(1);
    await inBothSchemes(page, async (scheme) => {
      await expect(bullet, scheme).not.toHaveCSS("background-color", CLEAR);
      expect(contrast(await surfaceOf(bullet), await surfaceOf(match)), scheme).toBeGreaterThanOrEqual(3);
    });
  };
  await visible(page.locator(".cm-searchMatch"));
  await page.keyboard.press("Enter");
  await visible(page.locator(".cm-searchMatch-selected"));
});

test("the size chosen for a new table can be told in its grid", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Dokument", "Neu");
  await expectEditorReady(page, errors);
  await page.getByRole("button", { name: "Tabelle", exact: true }).click();
  const cells = page.locator("[data-panel] button");
  // Acht Spalten: die dritte Zelle der dritten Zeile.
  await cells.nth(18).hover();
  await expect(page.getByText("3 × 3 Tabelle")).toBeVisible();
  await inBothSchemes(page, async (scheme) => {
    await expect
      .poll(async () => (await surfaceOf(cells.nth(0))) !== (await surfaceOf(cells.nth(3))), scheme)
      .toBe(true);
    expect(await surfaceOf(cells.nth(17)), scheme).toBe(await surfaceOf(cells.nth(0)));
  });
  // Mit der Tastatur: Der Fokusring liegt auf der Füllung und ist sonst in derselben Farbe.
  await page.keyboard.press("Tab");
  const focused = page.locator("[data-panel] button:focus-visible");
  await inBothSchemes(page, async (scheme) => {
    await expect(focused, scheme).toHaveCSS("outline-style", "solid");
    await expect(focused, scheme).toHaveCSS(
      "outline-color",
      scheme === "light" ? "rgb(255, 255, 255)" : "rgb(0, 0, 0)",
    );
    // Ganz in der Füllung: Außerhalb ist HighlightText so hell oder dunkel wie die Seite.
    const beyond = await focused.evaluate((node) => {
      const { outlineOffset, outlineWidth } = getComputedStyle(node);
      return Number.parseFloat(outlineOffset) + Number.parseFloat(outlineWidth);
    });
    expect(beyond, scheme).toBeLessThanOrEqual(0);
  });
});
