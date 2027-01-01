import { join } from "node:path";
import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import { collectErrors, createFile, expectEditorReady, openOwnFolder } from "./app";

/** Gemeinsames der Specs zu langen Menüs (menu-height.spec.ts, menu-resize.spec.ts). */

export const testFile = (name: string) => join(import.meta.dirname, "../test-files", name);

export const panelOf = (button: Locator) => button.locator("xpath=following-sibling::*[1]");

/** Was an einem offenen Menü nicht stimmt; leer, wenn man alles sieht oder im Menü hinscrollen kann. */
export const troubleOf = (panel: Locator) =>
  panel.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const { clientWidth, clientHeight } = document.documentElement;
    const trouble: string[] = [];
    if (box.left < 0 || box.right > clientWidth) trouble.push(`quer: ${box.left} bis ${box.right}`);
    if (box.top < 0 || box.bottom > clientHeight) trouble.push(`hoch: ${box.top} bis ${box.bottom}`);
    // Ein Rand nach innen versetzt: Dort muss überall das Menü selbst liegen, nichts davor und nichts abgeschnitten.
    for (const x of [box.left + 12, box.right - 12])
      for (const y of [box.top + 12, box.bottom - 12])
        if (!node.contains(document.elementFromPoint(x, y)))
          trouble.push(`verdeckt bei ${Math.round(x)}, ${Math.round(y)}`);
    if (document.documentElement.scrollHeight > clientHeight) trouble.push("die Seite scrollt");
    if (node.scrollWidth > node.clientWidth) trouble.push("das Menü scrollt quer");
    // Passt nicht alles hinein, steht unten ein angeschnittener Eintrag: Er zeigt, dass es weitergeht.
    if (node.scrollHeight > node.clientHeight) {
      // Durch Schrift oder Bild geschnitten: Zwischen zwei Zeilen sähe der Eintrag vollständig aus.
      const parts = [...node.querySelectorAll("button")].flatMap((entry) => {
        const range = document.createRange();
        range.selectNodeContents(entry);
        return [...range.getClientRects()];
      });
      const isCut = parts.some(({ top, bottom }) => top < box.bottom - 3 && bottom > box.bottom + 3);
      if (!isCut) trouble.push("nichts zeigt, dass es weitergeht");
    }
    return trouble;
  });

export const newFile = async (
  page: Page,
  testInfo: TestInfo,
  kind: "Dokument" | "Tabelle" | "Präsentation",
) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, kind, "Neu");
  await expectEditorReady(page, errors);
};

/** Die Schriftgröße in den Einstellungen des Browsers: Anders als an `html` zählt sie auch für die Breakpoints. */
export const largeType = async (page: Page) => {
  const browser = await page.context().newCDPSession(page);
  await browser.send("Page.setFontSizes", { fontSizes: { standard: 32 } });
  await expect
    .poll(() => page.evaluate(() => getComputedStyle(document.documentElement).fontSize))
    .toBe("32px");
};
