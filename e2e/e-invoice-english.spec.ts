import { join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import { collectErrors, credentialsFor, openDocument, signUp, upload } from "./app";
import { violations } from "./axe";

/** Der Dialog „Als E-Rechnung (ZUGFeRD)“ in der englischen Oberfläche: kein Wort der App auf Deutsch. */
test.use({ locale: "en-US" });

/** Was nur auf Deutsch vorkommt; Namen und Anschriften aus dem Dokument stehen in Feldern, nicht im Text. */
const GERMAN = /[äöüßÄÖÜ]|\b(?:Position|Stück|Stunde|Einheit|Monat|fehlt|hat|ist|kein\w*|der|die|das|und)\b/;

/** Alle Meldungen im Dialog und als Beschreibung eines Felds, dazu die Einheiten. */
const saidIn = async (dialog: Locator) => [
  ...(await dialog.getByRole("listitem").allTextContents()),
  ...(await dialog.locator("option").allTextContents()),
  ...(await dialog.locator("[aria-describedby]").evaluateAll((fields) =>
    fields.map((field) =>
      (field.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .map((id) => document.getElementById(id)?.textContent)
        .join(" "),
    ),
  )),
];

test("says in English what is missing, and the units, in an English interface", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await upload(page, join(import.meta.dirname, "../test-files/rechnung.docx"), "rechnung.docx");
  await openDocument(page, "rechnung.docx", errors);
  await page.getByRole("menubar").getByRole("menuitem", { name: "File", exact: true }).click();
  await page.getByRole("menuitem", { name: "As e-invoice (ZUGFeRD)…" }).click();
  const dialog = page.getByRole("dialog", { name: "As e-invoice (ZUGFeRD)" });
  await expect(dialog.getByLabel("Unit, item 1").locator("option")).toHaveText([
    "Piece",
    "Unit",
    "Hour",
    "Day",
    "Month",
    "Lump sum",
    "Kilogram",
    "Meter",
  ]);

  const wrong = [
    ["Invoice", "Invoice number", "", "The invoice number is missing."],
    ["Invoice", "Invoice date", "", "The invoice date is missing."],
    ["Seller", "IBAN", "DE1", "The IBAN is not valid."],
    ["Buyer", "City", "", "The buyer’s address is incomplete (street, postcode, city)."],
    ["Items", "Description, item 1", "", "Item 1 has no description."],
    [
      "Items",
      "Quantity, item 1",
      "1o0",
      "Item 1 needs a quantity like 2,5 (decimal comma, up to six decimals).",
    ],
    [
      "Items",
      "Unit price, item 1",
      "1o0",
      "Item 1 needs a net unit price like 1.234,50 (decimal comma, up to six decimals).",
    ],
    ["Items", "VAT, item 2", "101", "Item 2 has no valid VAT rate (e.g. 19)."],
  ] as const;
  const fieldOf = (group: string, label: string) =>
    dialog.getByRole("group", { name: group, exact: true }).getByLabel(label, { exact: true });
  for (const [group, label, value] of wrong) await fieldOf(group, label).fill(value);
  await dialog.getByRole("button", { name: "Create e-invoice" }).click();
  for (const [group, label, , message] of wrong)
    await expect(fieldOf(group, label)).toHaveAccessibleDescription(message);
  const said = await saidIn(dialog);
  expect(said.length).toBeGreaterThan(wrong.length);
  expect(said.filter((text) => GERMAN.test(text))).toEqual([]);
  expect(await violations(page, "dialog")).toEqual([]);

  for (const number of [2, 1]) await dialog.getByRole("button", { name: `Remove item ${number}` }).click();
  await expect(dialog.getByRole("alert")).toHaveText("The invoice has no items.");
});
