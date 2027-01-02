import { copyFile, readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, type Locator, type Page, type TestInfo, test } from "@playwright/test";
import { decodePDFRawStream, PDFDocument, PDFName, PDFRawStream } from "pdf-lib";
import { collectErrors, openDocument, openOwnFolder, upload } from "./app";
import { violations } from "./axe";
import { openDialog, readEmbeddedInvoice } from "./einvoice";

/** E-Rechnung aus test-files/rechnung.docx: Dialog, Download, Zurücklesen; fehlende und falsche Angaben. */

const rechnung = join(import.meta.dirname, "../test-files/rechnung.docx");

/** Die Zeile unter den Summen: leer, oder warum keine dastehen, oder dass sie nicht die im Dokument sind. */
const notice = (dialog: Locator) => dialog.getByTestId("totals-notice");

/** Was sie sagt, solange eine Zahl fehlt. */
const NO_SUMS = "Summen erscheinen, sobald Menge, Preis und Steuersatz jeder Position gültig sind.";

const xmpOf = async (pdf: Uint8Array) => {
  const stream = (await PDFDocument.load(pdf)).catalog.lookup(PDFName.of("Metadata"));
  if (!(stream instanceof PDFRawStream)) return "";
  return new TextDecoder().decode(
    stream.dict.has(PDFName.of("Filter")) ? decodePDFRawStream(stream).decode() : stream.contents,
  );
};

test("makes a ZUGFeRD invoice from the filled-in invoice template", async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, rechnung, "rechnung.docx");
  await openDocument(page, "rechnung.docx", errors);

  const dialog = await openDialog(page);
  // What the document says, read from it.
  await expect(dialog.getByLabel("Rechnungsnummer")).toHaveValue("RE-2026-0042");
  await expect(dialog.getByLabel("Rechnungsdatum")).toHaveValue("2026-10-23");
  await expect(dialog.getByLabel("Fällig am")).toHaveValue("2026-11-06");
  const seller = dialog.getByRole("group", { name: "Rechnungssteller" });
  const buyer = dialog.getByRole("group", { name: "Empfänger" });
  await expect(seller.getByLabel("Name")).toHaveValue("Lagertechnik Weber GmbH");
  await expect(seller.getByLabel("IBAN")).toHaveValue("DE02 1203 0000 0000 2020 51");
  await expect(buyer.getByLabel("Ort")).toHaveValue("Bühl");
  await expect(dialog.getByLabel("Beschreibung, Position 2")).toHaveValue("Einrichtung vor Ort");
  await expect(dialog.getByLabel("Summen")).toContainText("1.125,74 €");
  // The lines add up to the total the document states: no warning.
  await expect(notice(dialog)).toHaveText("");

  // What the document does not say, or says loosely, completed by hand.
  await dialog.getByLabel("Einheit, Position 2").selectOption("HUR");
  await seller.getByLabel("E-Mail").fill("rechnung@lagertechnik-weber.example");

  const download = page.waitForEvent("download", { timeout: 90_000 });
  await dialog.getByRole("button", { name: "E-Rechnung erstellen" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("rechnung (E-Rechnung).pdf");
  const path = (await file.path()) as string;
  // Kept for CI, which checks it with the Mustang validator (EN 16931 rules and PDF/A-3).
  await copyFile(path, testInfo.outputPath("rechnung.zugferd.pdf"));
  const pdf = new Uint8Array(await readFile(path));

  const embedded = await readEmbeddedInvoice(pdf);
  expect(embedded?.filename).toBe("factur-x.xml");
  expect(embedded?.invoice).toMatchObject({
    ok: true,
    value: {
      number: "RE-2026-0042",
      issueDate: "2026-10-23",
      dueDate: "2026-11-06",
      seller: {
        name: "Lagertechnik Weber GmbH",
        vatId: "DE123456789",
        email: "rechnung@lagertechnik-weber.example",
      },
      buyer: "Musterhandel KG",
      net: 94600,
      tax: 17974,
      gross: 112574,
      lines: [
        { description: "Barcode-Scanner", quantity: 4000, net: 75600 },
        { description: "Einrichtung vor Ort", quantity: 2000, unitCode: "HUR", net: 19000 },
      ],
    },
  });
  const xmp = await xmpOf(pdf);
  expect(xmp).toContain("<pdfaid:part>3</pdfaid:part>");
  expect(xmp).toContain("<fx:ConformanceLevel>EN 16931</fx:ConformanceLevel>");

  // The seller's details are remembered in this browser: what the document lacks comes from there.
  const again = await openDialog(page);
  await expect(again.getByRole("group", { name: "Rechnungssteller" }).getByLabel("E-Mail")).toHaveValue(
    "rechnung@lagertechnik-weber.example",
  );
  await again.getByRole("button", { name: "Abbrechen" }).click();
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});

test("says what a document that is no invoice lacks", async ({ page }, testInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/hello.docx"), "hello.docx");
  await openDocument(page, "hello.docx", errors);

  const dialog = await openDialog(page);
  await dialog.getByRole("button", { name: "E-Rechnung erstellen" }).click();
  // Was zu keinem Feld gehört, steht unten; das andere bei seinen Feldern.
  await expect(dialog.getByRole("alert").getByRole("listitem")).toHaveText([
    "Die Rechnung hat keine Positionen.",
  ]);
  await expect(dialog.getByRole("group", { name: "Rechnung", exact: true })).toContainText(
    "Die Rechnungsnummer fehlt.",
  );
  const seller = dialog.getByRole("group", { name: "Rechnungssteller" });
  const needed = "Der Rechnungssteller braucht eine USt-IdNr. oder eine Steuernummer.";
  for (const label of ["USt-IdNr.", "Steuernummer"]) {
    await expect(seller.getByLabel(label)).toHaveAttribute("aria-invalid", "true");
    await expect(seller.getByLabel(label)).toHaveAccessibleDescription(needed);
  }
  expect(await violations(page, "dialog")).toEqual([]);
});

/** Der Dialog zur Rechnung, deren Nummer, Ort und zweite Beschreibung fehlen. */
const openIncomplete = async (page: Page, testInfo: TestInfo) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, rechnung, "rechnung.docx");
  await openDocument(page, "rechnung.docx", errors);
  const dialog = await openDialog(page);
  await dialog.getByLabel("Rechnungsnummer").fill("");
  await dialog.getByRole("group", { name: "Empfänger" }).getByLabel("Ort").fill("");
  await dialog.getByLabel("Beschreibung, Position 2").fill("");
  return dialog;
};

for (const scheme of ["light", "dark"] as const) {
  for (const width of [1280, 390]) {
    test(`marks the fields that lack something and goes to the first (${scheme}, ${width} px)`, async ({
      page,
    }, testInfo) => {
      await page.emulateMedia({ colorScheme: scheme });
      const dialog = await openIncomplete(page, testInfo);
      await page.setViewportSize({ width, height: 800 });
      await dialog.getByRole("button", { name: "E-Rechnung erstellen" }).click();

      const number = dialog.getByLabel("Rechnungsnummer");
      await expect(number).toBeFocused();
      await expect(number).toBeInViewport({ ratio: 1 });
      await expect(number).toHaveAccessibleDescription("Die Rechnungsnummer fehlt.");
      await expect(dialog.getByText("Die Rechnungsnummer fehlt.")).toBeInViewport({ ratio: 1 });
      const city = dialog.getByRole("group", { name: "Empfänger" }).getByLabel("Ort");
      await expect(city).toHaveAccessibleDescription(
        "Anschrift des Empfängers ist unvollständig (Straße, PLZ, Ort).",
      );
      const description = dialog.getByLabel("Beschreibung, Position 2");
      await expect(description).toHaveAccessibleDescription("Position 2 hat keine Beschreibung.");
      const marked = dialog.locator('[aria-invalid="true"]');
      await expect(marked).toHaveCount(3);
      const danger = scheme === "light" ? "rgb(185, 28, 28)" : "rgb(248, 113, 113)";
      for (const field of await marked.all()) await expect(field).toHaveCSS("border-top-color", danger);
      expect(await violations(page, "dialog")).toEqual([]);

      // Ausgefüllt ist ein Feld nicht mehr markiert; der nächste Versuch geht zum nächsten.
      await number.fill("RE-1");
      await expect(number).not.toHaveAttribute("aria-invalid", "true");
      await expect(number).toHaveAccessibleDescription("");
      await dialog.getByRole("button", { name: "E-Rechnung erstellen" }).click();
      await expect(city).toBeFocused();
      await expect(city).toBeInViewport({ ratio: 1 });
    });
  }
}

/** Beschriftung, falscher Wert und die Meldung dazu. */
type Wrong = [label: string, value: string, message: string | RegExp];

test("connects every field that can be wrong with its message", async ({ page }, testInfo) => {
  const dialog = await openIncomplete(page, testInfo);
  const address = (who: string) => `Anschrift ${who} ist unvollständig (Straße, PLZ, Ort).`;
  const party = (who: string): Wrong[] => [
    ["Name", "", `Name ${who} fehlt.`],
    ["Straße", "", address(who)],
    ["PLZ", "", address(who)],
    ["Ort", "", address(who)],
    ["Land", "", `Land ${who} fehlt (zwei Buchstaben, z. B. DE).`],
    ["USt-IdNr.", "123", `USt-IdNr. ${who} beginnt nicht mit dem Länderkürzel (z. B. DE123456789).`],
  ];
  const groups: Record<string, Wrong[]> = {
    Rechnung: [
      ["Rechnungsnummer", "", "Die Rechnungsnummer fehlt."],
      ["Rechnungsdatum", "", "Das Rechnungsdatum fehlt."],
      ["Fällig am", "", "Das Fälligkeitsdatum fehlt."],
      ["Leistung bis", "2026-01-01", "Der Leistungszeitraum endet vor seinem Beginn."],
    ],
    Rechnungssteller: [...party("des Rechnungsstellers"), ["IBAN", "DE1", "Die IBAN stimmt nicht."]],
    Empfänger: party("des Empfängers"),
    Positionen: [
      ["Beschreibung, Position 1", "", "Position 1 hat keine Beschreibung."],
      ["Menge, Position 1", "0", "Position 1 hat keine Menge."],
      ["Einzelpreis, Position 2", "-5", /^Position 2 hat einen negativen Einzelpreis/],
      ["Umsatzsteuer, Position 2", "101", "Position 2 hat keinen gültigen Steuersatz (z. B. 19)."],
    ],
  };
  const fields = Object.entries(groups).flatMap(([name, wrong]) =>
    wrong.map(([label, value, message]) => ({
      field: dialog.getByRole("group", { name, exact: true }).getByLabel(label, { exact: true }),
      value,
      message,
    })),
  );
  await dialog.getByLabel("Leistung vom").fill("2026-10-01");
  for (const { field, value } of fields) await field.fill(value);
  await dialog.getByRole("button", { name: "E-Rechnung erstellen" }).click();
  for (const { field, message } of fields) {
    await expect(field).toHaveAttribute("aria-invalid", "true");
    await expect(field).toHaveAccessibleDescription(message);
  }
});

test("asks for a price, a quantity and a tax rate it cannot read, and shows no sum until then", async ({
  page,
}, testInfo) => {
  const dialog = await openIncomplete(page, testInfo);
  await dialog.getByLabel("Rechnungsnummer").fill("RE-1");
  await dialog.getByRole("group", { name: "Empfänger" }).getByLabel("Ort").fill("Bühl");
  await dialog.getByLabel("Beschreibung, Position 2").fill("Einrichtung");
  const sums = dialog.getByLabel("Summen");
  await expect(sums).toContainText("1.125,74 €");
  for (const [label, good, message] of [
    [
      "Einzelpreis, Position 1",
      "189,00",
      "Position 1 hat keinen lesbaren Einzelpreis (z. B. 1.234,50; höchstens sechs Nachkommastellen).",
    ],
    [
      "Menge, Position 1",
      "4",
      "Position 1 hat keine lesbare Menge (z. B. 2,5; höchstens sechs Nachkommastellen).",
    ],
    ["Umsatzsteuer, Position 1", "19", "Position 1 hat keinen gültigen Steuersatz (z. B. 19)."],
  ] as const) {
    const field = dialog.getByLabel(label, { exact: true });
    for (const wrong of ["", "abc", "1o0"]) {
      await field.fill(wrong);
      await expect(sums).not.toContainText("€");
      // Ein Strich allein sagt einem Screenreader nichts.
      await expect(sums.getByText("noch offen")).toHaveCount(3);
      await dialog.getByRole("button", { name: "E-Rechnung erstellen" }).click();
      await expect(field).toBeFocused();
      await expect(field).toHaveAttribute("aria-invalid", "true");
      await expect(field).toHaveAccessibleDescription(message);
      // Ohne Summe gibt es auch nichts, was von der im Dokument abweicht.
      await expect(notice(dialog)).toHaveText(NO_SUMS);
    }
    await field.fill(good);
    await expect(sums).toContainText("1.125,74 €");
  }
  await dialog.getByLabel("Einzelpreis, Position 1").fill("");
  await expect(dialog.getByRole("cell", { name: "noch offen", exact: true })).toHaveCount(1);
  await dialog.getByLabel("Einzelpreis, Position 1").fill("0");
  await dialog.getByLabel("Umsatzsteuer, Position 1").fill("0");
  await expect(dialog.locator('[aria-invalid="true"]')).toHaveCount(0);
  await expect(sums).toContainText("190,00 €");
});

test("says why no sum is shown, before anything is clicked, and only then", async ({ page }, testInfo) => {
  const dialog = await openIncomplete(page, testInfo);
  // Die Zeile ist vorher schon da, sonst bliebe ihr Text für einen Screenreader oft stumm.
  const reason = notice(dialog);
  await expect(reason).toHaveRole("status");
  await expect(reason).toHaveText("");
  const sums = dialog.getByLabel("Summen");
  for (const [label, good] of [
    ["Einzelpreis, Position 1", "189,00"],
    ["Menge, Position 1", "4"],
    ["Umsatzsteuer, Position 1", "19"],
  ] as const) {
    const field = dialog.getByLabel(label, { exact: true });
    await field.fill("1o0");
    await expect(reason).toHaveText(NO_SUMS);
    await expect(reason).toBeVisible();
    await expect(dialog.locator('[aria-invalid="true"]')).toHaveCount(0);
    await field.fill(good);
    await expect(reason).toHaveText("");
    await expect(sums).toContainText("€");
  }
  // Eine neue Position hat noch keinen Preis.
  await dialog.getByRole("button", { name: "Position hinzufügen" }).click();
  await expect(reason).toHaveText(NO_SUMS);
  // Ohne Umsatzsteuer fehlt auch kein Steuersatz.
  await dialog.getByRole("combobox", { name: /^Umsatzsteuer/ }).selectOption("small-business");
  await expect(reason).toHaveText("Summen erscheinen, sobald Menge und Preis jeder Position gültig sind.");
  // Stehen Summen da und weichen ab, sagt dieselbe Zeile das.
  await dialog.getByRole("button", { name: "Position 3 entfernen" }).click();
  await expect(reason).toHaveText(/^Im Dokument steht ein Rechnungsbetrag von 1\.125,74/);
});

/** Was die Zeile unter den Summen von jetzt an nacheinander sagt. */
const recordNotice = async (dialog: Locator) => {
  const said = await notice(dialog).evaluateHandle((line) => {
    const texts: string[] = [];
    new MutationObserver(() => texts.push(line.textContent ?? "")).observe(line, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    return texts;
  });
  return async () => (await said.jsonValue()).filter((text) => text !== "");
};

test("says that the sums differ once the typing stops, not with every digit", async ({ page }, testInfo) => {
  const dialog = await openIncomplete(page, testInfo);
  const price = dialog.getByLabel("Einzelpreis, Position 1");
  await price.fill("");
  await expect(notice(dialog)).toHaveText(NO_SUMS);
  const said = await recordNotice(dialog);
  await price.pressSequentially("1234", { delay: 100 });
  await expect(notice(dialog)).toHaveText(/^Im Dokument steht ein Rechnungsbetrag von 1\.125,74/);
  expect(await said()).toHaveLength(1);
});

test("waits for the end of the typing also when a sum comes by that it named before", async ({
  page,
}, testInfo) => {
  const dialog = await openIncomplete(page, testInfo);
  const price = dialog.getByLabel("Einzelpreis, Position 1");
  await price.fill("10");
  await expect(notice(dialog)).toHaveText(/ergeben 273,70/);
  await price.fill("");
  await expect(notice(dialog)).toHaveText(NO_SUMS);
  const said = await recordNotice(dialog);
  // Unterwegs steht wieder 10 da.
  await price.pressSequentially("1000", { delay: 100 });
  await expect(notice(dialog)).toHaveText(/ergeben 4\.986,10/);
  expect(await said()).toHaveLength(1);
});

test("keeps the line below the sums inside the dialog with large text on a narrow phone", async ({
  page,
}, testInfo) => {
  const dialog = await openIncomplete(page, testInfo);
  await page.setViewportSize({ width: 320, height: 740 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  for (const [price, text] of [
    ["", NO_SUMS],
    ["1234", /^Im Dokument steht/],
  ] as const) {
    await dialog.getByLabel("Einzelpreis, Position 1").fill(price);
    await expect(notice(dialog)).toHaveText(text);
    // Was links aus dem Dialog ragt, lässt sich auch nicht hereinrollen.
    const room = await notice(dialog).evaluate(
      (line) =>
        line.getBoundingClientRect().left - (line.closest("fieldset")?.getBoundingClientRect().left ?? 0),
    );
    expect(room, String(text)).toBeGreaterThanOrEqual(0);
  }
});

test("keeps the buttons whole with large text on a phone", async ({ page }, testInfo) => {
  const dialog = await openIncomplete(page, testInfo);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  for (const name of ["Position hinzufügen", "E-Rechnung erstellen"]) {
    const button = dialog.getByRole("button", { name });
    const cut = await button.evaluate((element) => element.scrollHeight - element.clientHeight);
    expect(cut, name).toBeLessThanOrEqual(0);
    expect((await button.boundingBox())?.height, name).toBeGreaterThanOrEqual(44);
    // Umbrochen zwischen den Wörtern, nicht mitten darin.
    const split = await button.evaluate((element) => {
      const text = [...element.childNodes].find((node) => node instanceof Text) as Text;
      return [...text.data.matchAll(/\p{L}+/gu)].flatMap((word) => {
        const range = document.createRange();
        range.setStart(text, word.index);
        range.setEnd(text, word.index + word[0].length);
        return range.getClientRects().length > 1 ? [word[0]] : [];
      });
    });
    expect(split, name).toEqual([]);
  }
});

test("gives both buttons at the bottom a finger's size on a phone", async ({ page }, testInfo) => {
  const dialog = await openIncomplete(page, testInfo);
  await page.setViewportSize({ width: 320, height: 740 });
  for (const name of ["Abbrechen", "E-Rechnung erstellen"])
    expect((await dialog.getByRole("button", { name }).boundingBox())?.height, name).toBeGreaterThanOrEqual(
      44,
    );
});

test("fits the reason for missing sums on every width, light and dark", async ({ page }, testInfo) => {
  const dialog = await openIncomplete(page, testInfo);
  await dialog.getByLabel("Einzelpreis, Position 1").fill("");
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    for (const width of [1280, 360, 320]) {
      await page.setViewportSize({ width, height: 800 });
      await expect(dialog.getByText(NO_SUMS)).toBeVisible();
      const over = await dialog.evaluate((element) => element.scrollWidth - element.clientWidth);
      expect(over, `${colorScheme}, ${width} px`).toBeLessThanOrEqual(0);
      // Die Farben wechseln nicht auf einmal.
      await expect
        .poll(() => violations(page, "dialog"), { message: `${colorScheme}, ${width} px` })
        .toEqual([]);
    }
  }
});

test("says which line was removed and how many are left", async ({ page }, testInfo) => {
  const dialog = await openIncomplete(page, testInfo);
  const said = dialog.getByTestId("removed-line");
  await expect(said).toHaveRole("status");
  const add = dialog.getByRole("button", { name: "Position hinzufügen" });
  await expect(said).toHaveText("");
  await add.click();
  await dialog.getByRole("button", { name: "Position 2 entfernen" }).press("Enter");
  await expect(said).toHaveText("Position 2 entfernt, noch 2 Positionen");
  await dialog.getByRole("button", { name: "Position 2 entfernen" }).press("Enter");
  await expect(said).toHaveText("Position 2 entfernt, noch 1 Position");
  // Nach „hinzufügen“ ist sie leer: Dieselbe Meldung noch einmal bliebe sonst stumm.
  await add.click();
  await expect(said).toHaveText("");
  await dialog.getByRole("button", { name: "Position 2 entfernen" }).press("Enter");
  await expect(said).toHaveText("Position 2 entfernt, noch 1 Position");
  await dialog.getByRole("button", { name: "Position 1 entfernen" }).press("Enter");
  await expect(said).toHaveText("Position 1 entfernt, keine Positionen mehr");
});

test("keeps the focus at the lines when one is removed, and says once that none is left", async ({
  page,
}, testInfo) => {
  const dialog = await openIncomplete(page, testInfo);
  const remove = (position: number) => dialog.getByRole("button", { name: `Position ${position} entfernen` });
  const add = dialog.getByRole("button", { name: "Position hinzufügen", exact: true });
  await remove(1).press("Enter");
  await expect(remove(2)).toHaveCount(0);
  await expect(remove(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(remove(1)).toHaveCount(0);
  await expect(add).toBeFocused();

  await dialog.getByRole("button", { name: "E-Rechnung erstellen" }).click();
  await expect(dialog.getByText("Die Rechnung hat keine Positionen.")).toBeVisible();
  await expect(notice(dialog)).toHaveText("");
});

test("tells a wrong field from a right one in forced colours", async ({ page }, testInfo) => {
  await page.emulateMedia({ forcedColors: "active" });
  const dialog = await openIncomplete(page, testInfo);
  await dialog.getByRole("button", { name: "E-Rechnung erstellen" }).click();
  // Die Fehlerfarbe weicht dort der Systemfarbe; der Rand muss sich anders unterscheiden.
  const city = (name: string) => dialog.getByRole("group", { name }).getByLabel("Ort");
  await expect(city("Empfänger")).toHaveAttribute("aria-invalid", "true");
  await expect(city("Rechnungssteller")).not.toHaveAttribute("aria-invalid", "true");
  const border = (field: Element) => {
    const { borderTopColor, borderTopStyle, borderTopWidth } = getComputedStyle(field);
    return `${borderTopWidth} ${borderTopStyle} ${borderTopColor}`;
  };
  expect(await city("Empfänger").evaluate(border)).not.toBe(await city("Rechnungssteller").evaluate(border));
});

for (const width of [1280, 360]) {
  test(`shows the message together with the field it is about (${width} px)`, async ({ page }, testInfo) => {
    const dialog = await openIncomplete(page, testInfo);
    await dialog.getByLabel("Rechnungsnummer").fill("RE-1");
    await page.setViewportSize({ width, height: 640 });
    // Der Name steht oben in seinem Teil, die Meldung unter dessen letztem Feld.
    for (const [group, message] of [
      ["Rechnungssteller", "Name des Rechnungsstellers fehlt."],
      ["Empfänger", "Name des Empfängers fehlt."],
    ] as const) {
      const name = dialog.getByRole("group", { name: group }).getByLabel("Name");
      await name.fill("");
      await dialog.getByRole("button", { name: "E-Rechnung erstellen" }).click();
      await expect(name).toBeFocused();
      await expect(name).toBeInViewport({ ratio: 1 });
      await expect(dialog.getByText(message)).toBeInViewport({ ratio: 1 });
      await name.fill("Muster GmbH");
    }
  });
}

test("brings the message into view when the first wrong field is below", async ({ page }, testInfo) => {
  const dialog = await openIncomplete(page, testInfo);
  await dialog.getByLabel("Rechnungsnummer").fill("RE-1");
  await page.setViewportSize({ width: 360, height: 640 });
  await dialog.getByRole("button", { name: "E-Rechnung erstellen" }).focus();
  // Zurückgerollt, der Fokus bleibt auf dem Knopf: Jetzt liegt das Feld unter dem Ausschnitt.
  await dialog.evaluate((element) => element.scrollTo(0, 0));
  await page.keyboard.press("Enter");
  await expect(dialog.getByRole("group", { name: "Empfänger" }).getByLabel("Ort")).toBeFocused();
  await expect(dialog.getByText("Anschrift des Empfängers ist unvollständig")).toBeInViewport({ ratio: 1 });
});

for (const width of [1280, 360]) {
  test(`shows the whole focus ring of a wrong field in a long table (${width} px)`, async ({
    page,
  }, testInfo) => {
    const dialog = await openIncomplete(page, testInfo);
    await dialog.getByLabel("Rechnungsnummer").fill("RE-1");
    await dialog.getByRole("group", { name: "Empfänger" }).getByLabel("Ort").fill("Bühl");
    for (let at = 3; at <= 25; at++)
      await dialog.getByRole("button", { name: "Position hinzufügen", exact: true }).click();
    await page.setViewportSize({ width, height: 640 });
    await dialog.getByRole("button", { name: "E-Rechnung erstellen" }).click();
    const field = dialog.getByLabel("Beschreibung, Position 2", { exact: true });
    await expect(field).toBeFocused();
    const room = await field.evaluate(
      (input) =>
        input.getBoundingClientRect().top - (input.closest("dialog")?.getBoundingClientRect().top ?? 0) - 1,
    );
    // Der Fokusring liegt 2 px außerhalb des Felds und ist 2 px dick, dazu 1 px Rand des Dialogs.
    expect(room).toBeGreaterThanOrEqual(4);
  });
}

/** Platz rechts vom Datum: 8 px Innenabstand, das Kalendersymbol (20 px) und 1 px Rand. */
const CALENDAR = 29;

/** Wie breit ein Datumsfeld sein muss, damit das Symbol nichts vom Datum verdeckt: am Bild eines breiten gemessen. */
const neededForDate = async (page: Page, date: Locator): Promise<number> => {
  const WIDE = 260;
  await date.evaluate((field, width) => {
    const copy = field.cloneNode() as HTMLInputElement;
    copy.id = "breites-datum";
    copy.style.cssText = `position: fixed; left: 8px; top: 8px; width: ${width}px; z-index: 1`;
    field.after(copy);
  }, WIDE);
  const copy = page.locator("#breites-datum");
  const picture = (await copy.screenshot()).toString("base64");
  await copy.evaluate((field) => field.remove());
  const end = await page.evaluate(
    async ([data, right]) => {
      const bytes = Uint8Array.from(atob(String(data)), (char) => char.charCodeAt(0));
      const image = await createImageBitmap(new Blob([bytes]));
      const context = new OffscreenCanvas(image.width, image.height).getContext("2d");
      if (!context) throw new Error("No canvas.");
      context.drawImage(image, 0, 0);
      const row = Math.round(image.height / 2) - 6;
      const { data: rgba } = context.getImageData(0, row, image.width - Number(right), 12);
      const width = image.width - Number(right);
      return Math.max(
        ...Array.from({ length: rgba.length / 4 }, (_, at) =>
          (rgba[at * 4] ?? 255) < 128 && at % width > 4 ? at % width : 0,
        ),
      );
    },
    [picture, CALENDAR + 4] as const,
  );
  expect(end, "a date in the picture").toBeGreaterThan(50);
  return end + CALENDAR;
};

test("shows whole dates and separate labels on a phone", async ({ page }, testInfo) => {
  const dialog = await openIncomplete(page, testInfo);
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 800 });
    const dates = dialog.locator('input[type="date"]');
    await expect(dates).toHaveCount(4);
    const needed = await neededForDate(page, dates.first());
    for (const date of await dates.all()) {
      expect((await date.boundingBox())?.width, `${width} px`).toBeGreaterThanOrEqual(needed);
    }
    const cut = await dialog
      .getByRole("group", { name: "Rechnung", exact: true })
      .locator("label > span:first-child")
      .evaluateAll((labels) =>
        labels
          .filter((label) => label.scrollWidth > (label.parentElement?.clientWidth ?? 0))
          .map((label) => label.textContent),
      );
    expect(cut, `${width} px`).toEqual([]);
  }
});
