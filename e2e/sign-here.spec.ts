import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFString } from "pdf-lib";
import { collectErrors, openDocument, openFileId, openOwnFolder, upload } from "./app";
import { drawAndFinish, openRequests } from "./signing";

/**
 * Vor Ort unterschreiben (docs/internals/pdf-signatures.md, „Signing on this device“, issue #106): Die Person, die
 * angefordert hat, gibt ihr Gerät weiter; aus der Liste des Vorgangs öffnet sich die Seite des Links
 * in einem neuen Tab, nur zum Lesen und Unterschreiben, und das fertige PDF liegt danach als neue
 * Datei neben dem Original.
 */

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

test("the owner hands over the device, and the person signs on it", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const fileId = openFileId(page);
  const dialog = await openRequests(page);
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await dialog.getByLabel("Name von Person 1").fill("Clara Diehl");
  await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("clara@example.org");
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();

  const here = dialog.getByRole("link", {
    name: "Hier unterschreiben lassen (Clara Diehl, öffnet einen neuen Tab)",
  });
  const link = await dialog.locator("[data-sign-link]").inputValue();
  await expect(here).toHaveAttribute("href", link);
  // Sichtbar steht nur der Anfang; Person und neuer Tab sind für Screenreader (sr-only).
  await expect(here).toHaveText(/^Hier unterschreiben lassen \(Clara Diehl, öffnet einen neuen Tab\)$/);
  await expect(here.locator(".sr-only")).toHaveText("(Clara Diehl, öffnet einen neuen Tab)");
  // Wer das Gerät weitergibt, liest vorher, dass der Editor dahinter offen bleibt.
  const hint = dialog.getByTestId("sign-here-hint");
  await expect(hint).toContainText("neuen Tab");
  await expect(hint).toContainText("Gib das Gerät nur zum Unterschreiben aus der Hand");
  const [signing] = await Promise.all([page.waitForEvent("popup"), here.click()]);
  await expect(signing).toHaveURL(link);
  // Nur lesen und unterschreiben: keine Menüs und Werkzeuge des Editors.
  await expect(signing.getByRole("menubar")).toHaveCount(0);
  const before = Date.now();
  await drawAndFinish(signing);
  await signing.close();

  await page.getByRole("button", { name: "Schließen" }).click();
  await openRequests(page);
  await expect(dialog.getByTestId("signature-request-status")).toHaveText("Fertig");
  await expect(dialog.getByRole("link", { name: /^Hier unterschreiben lassen/ })).toHaveCount(0);
  // Niemand mehr, der hier unterschreiben könnte: kein Hinweis.
  await expect(hint).toHaveCount(0);
  await dialog.getByRole("link", { name: "Unterschriebenes PDF öffnen" }).click();
  await expect(page).toHaveURL(/\/edit\//);
  const resultId = openFileId(page);
  expect(resultId).not.toBe(fileId);

  // Das PDF hält fest, wann unterschrieben wurde: /M der Unterschrift (ISO 32000-1, 12.5.2).
  const signed = await PDFDocument.load(
    new Uint8Array(await (await page.request.get(`/api/files/${resultId}/content`)).body()),
  );
  const inks = signed
    .getPages()
    .flatMap((shown) => shown.node.lookupMaybe(PDFName.of("Annots"), PDFArray)?.asArray() ?? [])
    .map((ref) => signed.context.lookup(ref, PDFDict))
    .filter((annot) => annot.get(PDFName.of("Subtype")) === PDFName.of("Ink"));
  expect(inks).toHaveLength(1);
  const date = inks[0]?.lookup(PDFName.of("M"), PDFString).decodeDate();
  // Auf die Sekunde genau, wie ein PDF-Datum sie schreibt.
  expect(date?.getTime()).toBeGreaterThanOrEqual(Math.floor(before / 1000) * 1000);
  expect(date?.getTime()).toBeLessThanOrEqual(Date.now());
});

test("someone who signs on the spot needs no address", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const dialog = await openRequests(page);
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  // Das Feld sagt selbst, dass es leer bleiben darf, sichtbar und im Namen.
  const email = dialog.getByRole("textbox", { name: "E-Mail-Adresse von Person 1 (freiwillig)" });
  await expect(email).toHaveAttribute("placeholder", "E-Mail-Adresse (freiwillig)");
  await dialog.getByLabel("Name von Person 1").fill("Clara Diehl");
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();

  // In der Liste steht nur der Name, ohne Lücke dahinter.
  const person = dialog.getByTestId("signature-request").getByRole("listitem");
  await expect(person.getByText("Clara Diehl", { exact: true }).first()).toHaveJSProperty(
    "textContent",
    "Clara Diehl",
  );
  const here = dialog.getByRole("link", { name: /^Hier unterschreiben lassen \(Clara Diehl, / });
  const [signing] = await Promise.all([page.waitForEvent("popup"), here.click()]);
  await drawAndFinish(signing);
  await signing.close();
  await page.getByRole("button", { name: "Schließen" }).click();
  await openRequests(page);
  await expect(dialog.getByTestId("signature-request-status")).toHaveText("Fertig");
});

test("in order, only the person whose turn it is can sign on this device", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const dialog = await openRequests(page);
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await dialog.getByLabel("Name von Person 1").fill("Clara Diehl");
  await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("clara@example.org");
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  await dialog.getByRole("button", { name: "Person hinzufügen" }).click();
  await dialog.getByLabel("Name von Person 2").fill("Dora Engel");
  await dialog.getByLabel("E-Mail-Adresse von Person 2").fill("dora@example.org");
  await dialog.getByLabel("Felder für Person 2", { exact: true }).check();
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  await dialog.getByLabel("Der Reihe nach unterschreiben, Person 1 zuerst").check();
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();

  await expect(dialog.getByTestId("signature-request")).toHaveCount(1);
  // Dora wartet: Ihre Seite sagte am Gerät nur, sie solle den Link später wieder öffnen.
  await expect(dialog.locator("[data-sign-link]")).toHaveCount(2);
  await expect(dialog.getByRole("link", { name: /^Hier unterschreiben lassen/ })).toHaveText([
    /^Hier unterschreiben lassen \(Clara Diehl, /,
  ]);
  await expect(
    dialog.getByRole("link", { name: "Hier unterschreiben lassen (Clara Diehl, öffnet einen neuen Tab)" }),
  ).toBeVisible();
});

test("back in the editor's tab, the open list shows the signature at once", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const dialog = await openRequests(page);
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await dialog.getByLabel("Name von Person 1").fill("Clara Diehl");
  await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("clara@example.org");
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();

  const here = dialog.getByRole("link", {
    name: "Hier unterschreiben lassen (Clara Diehl, öffnet einen neuen Tab)",
  });
  const [signing] = await Promise.all([page.waitForEvent("popup"), here.click()]);
  await drawAndFinish(signing);
  await signing.close();
  // Zurück im Tab des Editors, auch wenn das Unterschreiben schnell ging. Headless meldet den
  // Wechsel des Tabs nicht; ein Browser tut es mit visibilitychange (Page Visibility).
  await page.bringToFront();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));

  // Der Dialog blieb offen: Die Liste zeigt die Unterschrift, der Knopf ist weg.
  await expect(dialog.getByTestId("signature-request-status")).toHaveText("Fertig");
  await expect(here).toHaveCount(0);
  // Was geschah, sagt die Live-Region; der Fokus, der auf dem Link lag, steht jetzt beim Stand.
  await expect(dialog.getByTestId("signature-request-notice")).toHaveText("Clara Diehl hat unterschrieben.");
  await expect(dialog.getByTestId("signature-request-status")).toBeFocused();
});

test("the link stays at the right end of its person at every width, and is easy to tap on a phone", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const dialog = await openRequests(page);
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  // Ein langer Name, damit die Zeile auch bei breiten Fenstern umbricht.
  const name = "Maximiliane Sophie Schwarzenberg-Lindqvist";
  await dialog.getByLabel("Name von Person 1").fill(name);
  await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("maximiliane.schwarzenberg@example.org");
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();
  const here = dialog.getByRole("link", { name: /^Hier unterschreiben lassen/ });
  const copy = dialog.getByRole("button", { name: `Link für ${name} kopieren` });
  const person = dialog.getByTestId("signature-request").getByRole("listitem");

  for (const width of [768, 1024, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const [link, button, row] = await Promise.all([
      here.boundingBox(),
      copy.boundingBox(),
      person.boundingBox(),
    ]);
    if (!link || !button || !row) throw new Error(`Nothing to measure at ${width} px.`);
    // Rechts in der Zeile der Person, nie links allein in einer eigenen.
    expect(link.x + link.width, `link at ${width} px`).toBeCloseTo(row.x + row.width, 0);
    expect(button.x + button.width, `copy at ${width} px`).toBeLessThanOrEqual(link.x + 1);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const tapped = await here.boundingBox();
  expect(tapped?.height).toBeGreaterThanOrEqual(44);
});

test("someone signing elsewhere leaves the focus where the owner is", async ({ page }, testInfo) => {
  test.setTimeout(240_000);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const dialog = await openRequests(page);
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await dialog.getByLabel("Name von Person 1").fill("Clara Diehl");
  await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("clara@example.org");
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  await dialog.getByRole("button", { name: "Person hinzufügen" }).click();
  await dialog.getByLabel("Name von Person 2").fill("Dora Engel");
  await dialog.getByLabel("E-Mail-Adresse von Person 2").fill("dora@example.org");
  await dialog.getByLabel("Felder für Person 2", { exact: true }).check();
  await dialog.getByRole("button", { name: "Nächste Seite" }).click();
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();

  // Clara unterschreibt über ihren Link in einem anderen Tab; der Fokus liegt derweil bei Dora.
  const clara = await dialog.getByRole("textbox", { name: "Link für Clara Diehl" }).inputValue();
  const signing = await page.context().newPage();
  await signing.goto(clara);
  await drawAndFinish(signing);
  await signing.close();
  const copyDora = dialog.getByRole("button", { name: "Link für Dora Engel kopieren" });
  await copyDora.focus();
  await page.bringToFront();
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true })));

  // Angesagt wird es; der Fokus springt nur, wenn sein Element verschwand (WCAG 3.2.2), hier nicht.
  await expect(dialog.getByTestId("signature-request-notice")).toHaveText("Clara Diehl hat unterschrieben.");
  await expect(copyDora).toBeFocused();
});
