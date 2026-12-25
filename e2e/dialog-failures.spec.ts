import { join } from "node:path";
import { expect, type Locator, type Page, type Route, test } from "@playwright/test";
import { createFolder, openOwnFolder, rowAction, upload } from "./app";

/**
 * Antwortet der Server nicht, liegt es nicht an der Eingabe (#359): Die Meldung steht im Dialog, das Feld bleibt
 * unmarkiert. Lehnt er Name oder Adresse ab, ist das Feld weiter ungültig und mit der Meldung verbunden.
 */

type Asked = { dialog: Locator; field: Locator; send: Locator; value: string };

/** Jeder Dialog mit einer gültigen Eingabe, vor dem Absenden. */
const DIALOGS: { name: string; open: (page: Page) => Promise<Asked> }[] = [
  {
    name: "Neuer Ordner",
    open: async (page) => {
      await page.getByRole("button", { name: "Neuer Ordner" }).click();
      const dialog = page.getByRole("dialog");
      const field = dialog.getByLabel("Name des Ordners");
      await field.fill("Rechnungen");
      return { dialog, field, send: dialog.getByRole("button", { name: "Anlegen" }), value: "Rechnungen" };
    },
  },
  {
    name: "Umbenennen",
    open: async (page) => {
      await rowAction(page, "Angebote", "Umbenennen");
      const dialog = page.getByRole("dialog");
      const field = dialog.getByRole("textbox");
      await field.fill("Rechnungen");
      return { dialog, field, send: dialog.getByRole("button", { name: "Umbenennen" }), value: "Rechnungen" };
    },
  },
  {
    name: "Neu aus Vorlage",
    open: async (page) => {
      await page.getByRole("button", { name: "Neu", exact: true }).click();
      await page.getByRole("menuitem", { name: "Aus Vorlage …" }).click();
      const dialog = page.getByRole("dialog", { name: "Neu aus Vorlage" });
      await dialog.getByRole("radio", { name: /^Rechnung/ }).check({ force: true });
      const field = dialog.getByLabel("Name der neuen Datei");
      await field.fill("Rechnung 7");
      return {
        dialog,
        field,
        send: dialog.getByRole("button", { name: "Anlegen und öffnen" }),
        value: "Rechnung 7",
      };
    },
  },
  {
    name: "Teilen",
    open: async (page) => {
      await page.getByRole("button", { name: "Angebote teilen" }).click();
      const dialog = page.getByRole("dialog");
      const field = dialog.getByLabel("E-Mail des Kontos");
      await field.fill("ben@example.org");
      return {
        dialog,
        field,
        send: dialog.getByRole("button", { name: "Teilen", exact: true }),
        value: "ben@example.org",
      };
    },
  },
];

const FAILURES: { how: string; answer: (route: Route) => Promise<void>; says: string }[] = [
  {
    how: "mit HTTP 500",
    answer: (route) => route.fulfill({ status: 500, body: "" }),
    says: "Der Server antwortet nicht wie erwartet (HTTP 500).",
  },
  {
    how: "gar nicht",
    answer: (route) => route.abort(),
    says: "Keine Antwort vom Server: Vielleicht hat es trotzdem geklappt. Sieh in der Dateiliste nach.",
  },
];

for (const { name, open } of DIALOGS)
  test(`„${name}“ does not blame what was typed when the server fails`, async ({ page }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Angebote");
    for (const { how, answer, says: usual } of FAILURES) {
      // „Teilen“ zeigt die Liste der Freigaben gleich darunter; dort steht, ob es geklappt hat.
      const says = name === "Teilen" && how === "gar nicht" ? "Der Server ist nicht erreichbar." : usual;
      const { dialog, field, send, value } = await open(page);
      await page.route("**/api/**", (route) =>
        route.request().method() === "GET" ? route.continue() : answer(route),
      );
      await send.click();
      await expect(dialog.getByRole("alert"), how).toHaveText(says);
      await expect.soft(field, how).not.toHaveAttribute("aria-invalid", "true");
      await expect.soft(field, how).toHaveAccessibleDescription("");
      await expect(field, how).toHaveValue(value);
      // Scheitert es noch einmal genauso, steht eine neue Meldung da; dieselbe sagte ein Screenreader nicht an.
      await dialog.getByRole("alert").evaluate((alert) => alert.setAttribute("data-heard", ""));
      await send.click();
      await expect.soft(dialog.locator('[role="alert"]:not([data-heard])'), how).toHaveText(says);
      await page.unroute("**/api/**");
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
  });

for (const { name, open } of DIALOGS)
  test(`„${name}“ keeps its message in place until the second answer is there`, async ({
    page,
  }, testInfo) => {
    // Auf dem Handy rutschte der Knopf sonst unter dem Finger weg, und ein Doppelklick traf neben den Dialog.
    await page.setViewportSize({ width: 360, height: 740 });
    await openOwnFolder(page, testInfo);
    await createFolder(page, "Angebote");
    const { dialog, send } = await open(page);
    const held: Route[] = [];
    await page.route("**/api/**", async (route) => {
      if (route.request().method() === "GET") await route.continue();
      else if (held.push(route) === 1) await route.fulfill({ status: 500, body: "" });
    });
    await send.click();
    const alert = dialog.getByRole("alert");
    await expect(alert).toBeVisible();
    await send.scrollIntoViewIfNeeded();
    const before = await send.boundingBox();
    await send.click();
    await expect.poll(() => held.length).toBe(2);
    await expect(send).toBeDisabled();
    await expect.soft(alert).toBeVisible({ timeout: 1_000 });
    expect.soft(await send.boundingBox()).toEqual(before);
    await held[1]?.fulfill({ status: 500, body: "" });
    await expect(send).toBeEnabled();
    await expect(alert).toBeVisible();
  });

test("the message goes when sharing works at the second try", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFolder(page, "Angebote");
  const { dialog, field, send } = await (DIALOGS[3] as (typeof DIALOGS)[number]).open(page);
  const answers = [
    { status: 500, body: "" },
    { status: 200, json: [] },
  ];
  await page.route("**/api/**/shares", (route) =>
    route.request().method() === "GET" ? route.continue() : route.fulfill(answers.shift()),
  );
  await send.click();
  await expect(dialog.getByRole("alert")).toBeVisible();
  await send.click();
  await expect(field).toHaveValue("");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
});

const expectBlamed = async ({ dialog, field, send }: Asked, typed: string, says: string) => {
  await field.fill(typed);
  await send.click();
  await expect(dialog.getByRole("alert")).toHaveText(says);
  // Auch hier steht beim zweiten Mal eine neue Meldung da, ob der Server ablehnt oder schon die Prüfung davor.
  await dialog.getByRole("alert").evaluate((alert) => alert.setAttribute("data-heard", ""));
  await send.click();
  await expect.soft(dialog.locator('[role="alert"]:not([data-heard])'), typed).toHaveText(says);
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(field).toHaveAccessibleDescription(says);
  await expect(field).toHaveValue(typed);
  await field.press("End");
  await field.press("x");
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect(field).toHaveAttribute("aria-invalid", "false");
};

test("a name that is taken or not allowed, and an unknown address, stay with their field", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await createFolder(page, "Angebote");
  await createFolder(page, "Belege");
  await upload(page, join(import.meta.dirname, "../test-files/hello.docx"), "hello.docx");
  const [folder, renaming, template, sharing] = DIALOGS;
  const taken = "In diesem Ordner gibt es schon etwas mit diesem Namen.";
  for (const [each, typed, says] of [
    [folder, "Belege", taken],
    [folder, "a/b", "Der Name enthält ein unzulässiges Zeichen."],
    [renaming, "Belege", taken],
    [template, "hello", taken],
    [sharing, "niemand@example.org", "Kein Konto mit dieser E-Mail."],
    [sharing, "ben@example", "Das ist keine gültige E-Mail-Adresse."],
  ] as const) {
    if (!each) throw new Error("No such dialog.");
    const asked = await each.open(page);
    await expectBlamed(asked, typed, says);
    await page.keyboard.press("Escape");
    await expect(asked.dialog).toHaveCount(0);
  }
});

test("a name that is only too long with its extension stays with its field", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await page.getByRole("button", { name: "Neu", exact: true }).click();
  await page.getByRole("menuitem", { name: "Dokument" }).click();
  const dialog = page.getByRole("dialog");
  // Mit „.docx“ sind es 257 Zeichen. Das merkt erst der Server, und seine Antwort hat keinen Code.
  await expectBlamed(
    {
      dialog,
      field: dialog.getByLabel("Name des Dokuments"),
      send: dialog.getByRole("button", { name: "Anlegen und öffnen" }),
      value: "",
    },
    "a".repeat(252),
    "Der Name ist zu lang.",
  );
});
