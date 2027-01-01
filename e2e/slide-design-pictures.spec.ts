import { expect, type Page } from "@playwright/test";
import { strFromU8 } from "fflate";
import { collectErrors, createFile, expectEditorReady, menuEntry, openAs, openOwnFolder } from "./app";
import { type Parts, savedParts } from "./office-picture";
import { shareOfDifference } from "./pixels";
import { test } from "./test";

/**
 * Die Bilder der mitgelieferten Designs liegen bei der Engine, nicht im Dokument, und kommen beim Speichern in die
 * Datei (packages/editor-core/src/media.ts themePictures, #553).
 */

const WITH_PICTURES = ["Klassisch", "Grünes Blatt", "Linien", "Safari"];
const WITHOUT = ["Leer", "Einfach", "Offiziell", "Office", "Gepunktet", "Ecke", "Schildkröte"];

const pickDesign = async (page: Page, name: string) => {
  await page.getByRole("menubar").getByRole("menuitem", { name: "Design", exact: true }).click();
  await menuEntry(page.getByRole("menu", { name: "Design" }), name).click();
};

/** Die Bilder, auf die ein Teil verweist, und wie viele davon leer oder nicht in der Datei sind. */
const picturesOf = (parts: Parts) => {
  const targets = Object.entries(parts)
    .filter(([name]) => name.endsWith(".rels"))
    .flatMap(([, bytes]) => [...strFromU8(bytes).matchAll(/\sTarget="[^"]*(media\/[^"]+)"/g)])
    .map(([, target]) => `ppt/${target}`);
  return { found: targets.length > 0, missing: targets.filter((target) => !parts[target]?.length) };
};

const openNew = async (page: Page, testInfo: Parameters<typeof openOwnFolder>[1]) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Präsentation", "Vortrag");
  await expectEditorReady(page, collectErrors(page));
};

const isModified = (page: Page) =>
  expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "true", { timeout: 20_000 });

test("every built-in design is saved with the pictures it refers to", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  await openNew(page, testInfo);
  for (const design of [...WITH_PICTURES, ...WITHOUT]) {
    // Nicht jede Ausgabe der Engine hat alle elf.
    await page.getByRole("menubar").getByRole("menuitem", { name: "Design", exact: true }).click();
    const entry = menuEntry(page.getByRole("menu", { name: "Design" }), design);
    if ((await entry.count()) === 0) {
      expect(WITH_PICTURES).not.toContain(design);
      await page.keyboard.press("Escape");
      continue;
    }
    await entry.click();
    await isModified(page);
    const { found, missing } = picturesOf(await savedParts(page));
    expect.soft(missing, design).toEqual([]);
    expect.soft(found, design).toBe(WITH_PICTURES.includes(design));
  }
});

for (const design of WITH_PICTURES)
  test(`the slide looks the same after “${design}” is saved and opened again`, async ({ page }, testInfo) => {
    await openNew(page, testInfo);
    const plain = await page.getByTestId("engine-frame").screenshot();
    await pickDesign(page, design);
    await isModified(page);
    await savedParts(page);
    await page.mouse.move(0, 0);
    const before = await page.getByTestId("engine-frame").screenshot();
    expect(await shareOfDifference(page, plain, before)).toBeGreaterThan(0.02);
    await page.reload();
    await expectEditorReady(page, collectErrors(page));
    await page.mouse.move(0, 0);
    await expect
      .poll(async () => shareOfDifference(page, before, await page.getByTestId("engine-frame").screenshot()))
      .toBeLessThan(0.01);
  });

test("someone else in the session saves the design with its pictures too", async ({
  page,
  browser,
}, testInfo) => {
  await openNew(page, testInfo);
  const other = await openAs(browser, page.url(), testInfo);
  await pickDesign(page, "Safari");
  await isModified(other.page);
  expect(picturesOf(await savedParts(other.page))).toEqual({ found: true, missing: [] });
});
