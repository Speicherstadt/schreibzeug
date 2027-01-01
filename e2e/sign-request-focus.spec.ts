import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import { collectErrors, denyClipboard, openDocument, openFileId, openOwnFolder, upload } from "./app";
import { violations } from "./axe";
import { openForm, openRequests } from "./signing";

/**
 * Der Dialog „Unterschriften anfordern“ mit der Tastatur (WCAG 2.4.3, 4.1.3): Nach jedem Schritt,
 * der Knöpfe aus- oder einhängt, steht der Fokus an einer sinnvollen Stelle, nie auf der Seite, und
 * was geschah, sagt eine Live-Region an, die die ganze Zeit im Dialog steht.
 */

const formular = join(import.meta.dirname, "../test-files/formular.pdf");

test("keeps the focus in the dialog at every step, and says what happened", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const dialog = await openRequests(page);
  // Von Anfang an da, auch leer: sonst sagt ein Screenreader die erste Meldung nicht an.
  const status = dialog.locator("[role=status][data-testid=signature-request-notice]");
  await expect(status).toHaveCount(1);
  // Und im Zugänglichkeitsbaum, auch leer: `display: none` nähme sie heraus (getByRole sieht sie dann nicht).
  await expect(dialog.getByRole("status")).toHaveCount(1);

  // „Neuer Vorgang …“: das Formular, der Fokus auf dem ersten Namen.
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).focus();
  await page.keyboard.press("Enter");
  await expect(dialog.getByLabel("Name von Person 1")).toBeFocused();
  await expect(status).toHaveCount(1);
  await expect(dialog.getByRole("status")).toHaveCount(1);

  await page.keyboard.type("Clara Diehl");
  await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("clara@example.org");
  // Ein Feld mit Entf entfernt: der Fokus geht zu „Feld hinzufügen“, wenn kein Feld mehr da ist.
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  await dialog.getByRole("button", { name: /^Feld für Clara Diehl auf Seite 1/ }).press("Delete");
  await expect(dialog.getByTestId("signature-field")).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Feld hinzufügen" })).toBeFocused();
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();

  // Eine Person entfernt: der Fokus geht zur vorigen.
  await dialog.getByRole("button", { name: "Person hinzufügen" }).click();
  await dialog.getByRole("button", { name: "Person 2 entfernen" }).click();
  await expect(dialog.getByLabel("Name von Person 1")).toBeFocused();

  // Angelegt: zurück in der Liste, auf „Neuer Vorgang …“, und die Region sagt es.
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();
  await expect(dialog.getByTestId("signature-request")).toHaveCount(1);
  await expect(dialog.getByRole("button", { name: "Neuer Vorgang …" })).toBeFocused();
  await expect(status).toHaveText("Vorgang angelegt. Gib die Links unten weiter.");

  // Abbrechen fragt nach, mit dem Fokus auf „Nein“; „Nein“ führt zurück zum Auslöser.
  const cancel = dialog.getByRole("button", { name: "Vorgang abbrechen …" });
  await cancel.click();
  await expect(dialog.getByRole("button", { name: "Nein" })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(cancel).toBeFocused();
  // „Ja, abbrechen“: der Fokus auf dem neuen Stand des Vorgangs.
  await cancel.click();
  await dialog.getByRole("button", { name: "Ja, abbrechen" }).click();
  await expect(dialog.getByTestId("signature-request-status")).toHaveText("Abgebrochen");
  await expect(dialog.getByTestId("signature-request-status")).toBeFocused();
  await expect(status).toHaveText("Vorgang abgebrochen; seine Links gelten nicht mehr.");
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
});

test("keeps sending in view, names what a copy button copies, and keeps a link with its button", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const dialog = await openRequests(page);
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  // Unter einer hohen Seite: Frist und Absenden bleiben am unteren Rand des Dialogs.
  await expect(dialog.getByRole("button", { name: "Unterschriften anfordern" })).toBeInViewport();
  await dialog.getByLabel("Name von Person 1").fill("Clara Diehl");
  await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("clara@example.org");
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  // Zwei Felder nacheinander liegen nicht aufeinander.
  const [first, second] = await dialog
    .getByTestId("signature-field")
    .evaluateAll((fields) => fields.map((field) => field.getBoundingClientRect().top));
  expect(Math.abs((first ?? 0) - (second ?? 0))).toBeGreaterThan(10);
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();

  // Der Knopf sagt das Kopieren selbst an, in einer Live-Region neben sich; die des Dialogs bleibt still.
  const copyButton = dialog.getByRole("button", { name: "Link für Clara Diehl kopieren" });
  await copyButton.click();
  await expect(dialog.getByRole("status").filter({ hasText: "Link für Clara Diehl kopiert." })).toHaveCount(
    1,
  );
  await expect(dialog.getByTestId("signature-request-notice")).not.toContainText("kopiert");
  await expect(copyButton).toBeFocused();
  // Verweigert die Zwischenablage das Schreiben, steht der Fehler da, ohne unbehandelte Ablehnung.
  const before = await copyButton.boundingBox();
  await denyClipboard(page);
  await copyButton.click();
  await expect(
    dialog
      .getByRole("status")
      .filter({ hasText: "Kopieren ging nicht. Markiere den Text und kopiere ihn selbst." }),
  ).toHaveCount(1);
  await expect(copyButton).toBeFocused();
  // Der Fehler steht unter Link und Knopf; die Gruppe bleibt rechts, der Knopf unter Zeiger und Fokus.
  const after = await copyButton.boundingBox();
  expect(
    Math.abs((after?.x ?? 0) - (before?.x ?? 0)),
    "the copy button moved when copying failed",
  ).toBeLessThan(8);
  expect(errors).toEqual([]);
  await dialog.getByRole("button", { name: "Vorgang abbrechen …" }).click();
  expect(await violations(page, "dialog"), "list with a request and the question").toEqual([]);
  await dialog.getByRole("button", { name: "Nein" }).click();

  // Am Handy: der Link und sein Knopf in einer Zeile.
  await page.setViewportSize({ width: 390, height: 844 });
  const link = await dialog.getByRole("textbox", { name: "Link für Clara Diehl" }).boundingBox();
  const copy = await dialog.getByRole("button", { name: "Link für Clara Diehl kopieren" }).boundingBox();
  expect(
    Math.abs((link?.y ?? 0) + (link?.height ?? 0) / 2 - ((copy?.y ?? 0) + (copy?.height ?? 0) / 2)),
  ).toBeLessThan(4);
  expect(await violations(page, "dialog"), "list on a phone").toEqual([]);
});

test("puts the added field of a second person beside the first person's, not on it", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const dialog = await openRequests(page);
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  await dialog.getByRole("button", { name: "Person hinzufügen" }).click();
  await dialog.getByLabel("Felder für Person 2", { exact: true }).check();
  await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  const [first, second] = await dialog
    .getByTestId("signature-field")
    .evaluateAll((fields) => fields.map((field) => field.getBoundingClientRect().top));
  expect(Math.abs((first ?? 0) - (second ?? 0))).toBeGreaterThan(10);
});

test("in order, announces where a person went, numbers the list, and forgets the order with one person left", async ({
  page,
}, testInfo) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, formular, "formular.pdf");
  await openDocument(page, "formular.pdf", errors);
  const dialog = await openRequests(page);
  await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
  await dialog.getByRole("button", { name: "Person hinzufügen" }).click();
  await dialog.getByRole("button", { name: "Person hinzufügen" }).click();
  const order = dialog.getByLabel("Der Reihe nach unterschreiben, Person 1 zuerst");
  await order.check();
  // Ohne Namen heißt eine Person nach ihrer Stelle: angesagt wird die neue.
  await dialog.getByRole("button", { name: "Person 3 nach oben" }).click();
  const status = dialog.getByTestId("signature-request-notice");
  await expect(status).toHaveText("Person 2 steht jetzt an Stelle 2.");
  // Der Papierkorb liegt nicht gleich neben „nach unten“: ein Fehltipp entfernt sonst die Person.
  const down = await dialog.getByRole("button", { name: "Person 1 nach unten" }).boundingBox();
  const remove = await dialog.getByRole("button", { name: "Person 1 entfernen" }).boundingBox();
  expect((remove?.x ?? 0) - ((down?.x ?? 0) + (down?.width ?? 0))).toBeGreaterThanOrEqual(12);
  // Mit einer Person ist die Reihenfolge weg; kommt eine dazu, ist der Schalter aus.
  await dialog.getByRole("button", { name: "Person 3 entfernen" }).click();
  await dialog.getByRole("button", { name: "Person 2 entfernen" }).click();
  // Die Ansage von eben bleibt nicht stehen.
  await expect(status).toHaveText("");
  await dialog.getByRole("button", { name: "Person hinzufügen" }).click();
  await expect(order).not.toBeChecked();
  await expect(dialog.getByRole("button", { name: "Person 1 nach unten" })).toHaveCount(0);

  // Angelegt der Reihe nach: eine nummerierte Liste.
  await order.check();
  for (const [number, name] of [
    [1, "Anna Berger"],
    [2, "Bernd Krause"],
  ] as const) {
    await dialog.getByLabel(`Name von Person ${number}`).fill(name);
    await dialog.getByLabel(`E-Mail-Adresse von Person ${number}`).fill(`person${number}@example.org`);
    await dialog.getByLabel(`Felder für Person ${number}`, { exact: true }).check();
    await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
  }
  await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();
  const people = dialog.getByTestId("signature-request").locator("ol");
  await expect(people.getByRole("listitem")).toHaveCount(2);
});

for (const width of [320, 360])
  test(`at ${width} px a long refusal below the list covers nothing that Tab reaches`, async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await upload(page, formular, "formular.pdf");
    await openDocument(page, "formular.pdf", errors);
    const file = `/api/files/${openFileId(page)}`;
    const field = { page: 0, x: 0.55, y: 0.8, width: 0.35, height: 0.08 };
    const signers = [{ name: "Clara Diehl", email: "clara@example.org", fields: [field] }];
    for (let count = 0; count < 3; count += 1) {
      const data = { version: 1, days: 7, signers };
      expect((await page.request.post(`${file}/signature-requests`, { data })).status()).toBe(201);
    }
    // Ein anderes Programm speichert die Datei; der Server lehnt den neuen Vorgang deshalb ab.
    const content = await (await page.request.get(`${file}/content`)).body();
    expect((await page.request.put(`${file}/content`, { data: content })).ok()).toBe(true);
    const dialog = await openRequests(page);
    await dialog.getByRole("button", { name: "Neuer Vorgang …" }).click();
    await dialog.getByLabel("Name von Person 1").fill("Clara Diehl");
    await dialog.getByLabel("E-Mail-Adresse von Person 1").fill("clara@example.org");
    await dialog.getByRole("button", { name: "Feld hinzufügen" }).click();
    await page.setViewportSize({ width, height: 640 });
    await dialog.getByRole("button", { name: "Unterschriften anfordern" }).click();
    await expect(dialog.getByRole("alert")).toContainText(
      "Die Datei wurde außerhalb des Editors gespeichert",
    );
    await dialog.getByRole("button", { name: "Abbrechen", exact: true }).click();
    await expect(dialog.getByTestId("signature-request")).toHaveCount(3);
    await expect(dialog.getByRole("alert")).toBeVisible();

    await dialog.evaluate((element) => element.scrollTo({ top: 0 }));
    const reached: string[] = [];
    const covered: string[] = [];
    for (let step = 0; step < 18; step += 1) {
      await page.keyboard.press("Tab");
      const found = await dialog.evaluate((element) => {
        const focused = document.activeElement;
        const footer = element.querySelector("[data-testid=signature-requests-footer]");
        if (!footer || !focused?.closest("[data-testid=signature-request]")) return null;
        const hidden = focused.getBoundingClientRect().bottom - footer.getBoundingClientRect().top;
        return { name: focused.getAttribute("aria-label") || focused.textContent || "", hidden };
      });
      if (found) reached.push(found.name);
      if (found && found.hidden > 1) covered.push(`${found.name}: ${Math.round(found.hidden)} px`);
    }
    expect(reached.length).toBeGreaterThan(10);
    expect(covered).toEqual([]);
  });

/** Wie viel vom Platzhalter eines Felds rechts abgeschnitten ist, in px; höchstens 0, wenn er ganz zu lesen ist. */
const placeholderCut = (field: Locator) =>
  field.evaluate((element) => {
    const input = element as HTMLInputElement;
    const style = getComputedStyle(input);
    const context = document.createElement("canvas").getContext("2d");
    if (!context) throw new Error("No canvas.");
    context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const around = [style.paddingLeft, style.paddingRight, style.borderLeftWidth, style.borderRightWidth];
    const room = around.reduce(
      (left, px) => left - Number.parseFloat(px),
      input.getBoundingClientRect().width,
    );
    return context.measureText(input.placeholder).width - room;
  });

test("says what an address is for, and in full at every width that it is optional (#106)", async ({
  page,
}, testInfo) => {
  test.setTimeout(120_000);
  const { dialog } = await openForm(page, testInfo);
  await expect.soft(dialog.getByText("Die E-Mail-Adresse steht nur in deiner Liste")).toBeVisible();
  await dialog.getByRole("button", { name: "Person hinzufügen" }).click();
  // Der Reihe nach kommen die Pfeile dazu: Dann haben die Felder am wenigsten Platz.
  await dialog.getByRole("checkbox", { name: /^Der Reihe nach unterschreiben/ }).check();
  const email = dialog.getByRole("textbox", { name: "E-Mail-Adresse von Person 2 (freiwillig)" });
  for (const width of [360, 640, 700, 768, 820, 1024, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.soft.poll(() => placeholderCut(email), { message: `${width} px` }).toBeLessThanOrEqual(0);
  }
});
