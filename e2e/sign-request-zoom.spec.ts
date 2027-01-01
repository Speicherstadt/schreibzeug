import { expect, type Page } from "@playwright/test";
import { openForm } from "./signing";
import { test } from "./test";

/** Mit doppelt so großem Text ragt am Handy nichts seitlich aus „Unterschriften anfordern“ (WCAG 1.4.4, 1.4.10). */

const sticksOut = (page: Page) =>
  page.evaluate(() => {
    const dialog = document.querySelector("dialog[open]");
    const edge = dialog?.getBoundingClientRect().right ?? 0;
    // Ein langes Wort ragt aus seinem Element, ohne es breiter zu machen; dann scrollt der Dialog quer.
    const sideways = (dialog?.scrollWidth ?? 0) - (dialog?.clientWidth ?? 0);
    const wide = [...(dialog?.querySelectorAll("*") ?? [])]
      .filter(
        (element) =>
          element.getBoundingClientRect().right > edge ||
          // Auch in der Höhe: Eine umgebrochene Beschriftung bleibt in ihrem Knopf.
          (element.matches("button:not([data-testid=field-page] *), a") &&
            element.scrollHeight > element.clientHeight + 1),
      )
      .map((element) => `${element.tagName} ${element.textContent?.trim().slice(0, 40)}`);
    return sideways > 0 ? [`scrolls sideways by ${sideways} px`, ...wide] : wide;
  });

for (const width of [320, 390])
  test(`with text at 200 % nothing sticks out of the dialog, ${width} px wide`, async ({
    page,
  }, testInfo) => {
    const { dialog, submit } = await openForm(page, testInfo);
    await dialog.getByRole("button", { name: "Person hinzufügen" }).click();
    await dialog.getByLabel("Name von Person 2").fill("Dr. Maximiliane von und zu Hohenstein-Waldenburg");
    await dialog
      .getByLabel("E-Mail-Adresse von Person 2")
      .fill("maximiliane.hohenstein-waldenburg@immobilienverwaltung.example.org");
    await dialog.getByLabel("Felder für Person 2").check();
    await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
    await page.setViewportSize({ width, height: 844 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    expect(await sticksOut(page)).toEqual([]);
    await dialog.getByLabel("Der Reihe nach unterschreiben").check();
    expect(await sticksOut(page)).toEqual([]);
    await submit.click();
    await expect(dialog.getByTestId("signature-request")).toBeVisible();
    await dialog.getByRole("button", { name: "Protokoll" }).click();
    await expect(dialog.getByText("Vorgang angelegt", { exact: true })).toBeVisible();
    expect(await sticksOut(page)).toEqual([]);
    await dialog.getByRole("button", { name: "Vorgang abbrechen …" }).click();
    expect(await sticksOut(page)).toEqual([]);
  });
