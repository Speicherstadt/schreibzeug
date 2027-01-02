import { expect, type Page, type Route, test } from "@playwright/test";
import { createFolder, credentialsFor, downloadWithName, openOwnFolder, row, rowAction, signUp } from "./app";

/**
 * Wer den Ordner verlässt, während etwas läuft, erfährt trotzdem, was scheiterte, und bekommt seine Datei (#772).
 */

const alert = (page: Page) => page.getByRole("alert");
const bar = (page: Page) => page.getByRole("group", { name: "Auswahl" });

const addFile = async (page: Page, name: string) => {
  await page
    .getByTestId("upload-input")
    .setInputFiles({ name, mimeType: "text/plain", buffer: Buffer.from(`Inhalt von ${name}`) });
  await expect(row(page, name)).toBeVisible();
};

const openFolderWithFiles = async (page: Page, testInfo: Parameters<typeof openOwnFolder>[1]) => {
  const own = await openOwnFolder(page, testInfo);
  await createFolder(page, "Ziel");
  for (const name of ["Eins.txt", "Zwei.txt"]) await addFile(page, name);
  return own;
};

/** Die Antworten auf passende Anfragen warten, bis das Ergebnis aufgerufen wird; erst dann gilt `answer`. */
const holdAnswers = async (
  page: Page,
  method: string,
  url: string,
  answer: (route: Route) => Promise<void>,
) => {
  const gate = Promise.withResolvers<void>();
  const asked = Promise.withResolvers<void>();
  await page.route(url, async (route) => {
    if (route.request().method() !== method) return route.fallback();
    asked.resolve();
    await gate.promise;
    await answer(route);
  });
  return async () => {
    await asked.promise;
    gate.resolve();
  };
};

const fail = (route: Route) =>
  route.fulfill({ status: 500, json: { error: { kind: "internal", message: "Gestört." } } });

/** In den anderen Ordner, und dort auf einen Knopf: Den Fokus nimmt eine späte Meldung nicht weg. */
const leave = async (page: Page) => {
  await page.getByRole("link", { name: "Ziel", exact: true }).click();
  await expect(page.getByTestId("node-table-empty")).toBeVisible();
  const button = page.getByRole("button", { name: "Neuer Ordner" });
  await button.focus();
  return button;
};

const moveAway = async (page: Page) => {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Ordner Ziel öffnen" }).click();
  await dialog.getByRole("button", { name: "Hierher verschieben" }).click();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
};

const REQUESTS: Record<"trash" | "move" | "download" | "copy", [method: string, url: string]> = {
  trash: ["POST", "**/api/nodes/*/trash"],
  move: ["PATCH", "**/api/nodes/*"],
  download: ["GET", "**/api/files/*/content*"],
  copy: ["POST", "**/api/files/*/copy"],
};

test("a download that is ready after leaving the folder arrives", async ({ page }, testInfo) => {
  await openFolderWithFiles(page, testInfo);
  const release = await holdAnswers(page, ...REQUESTS.download, (route) => route.continue());
  await rowAction(page, "Eins.txt", "Herunterladen");
  await leave(page);
  const { name } = await downloadWithName(page, release);
  expect(name).toBe("Eins.txt");
  await expect(alert(page)).toHaveCount(0);
});

const ONE = [
  ["trash", "In den Papierkorb", "„Eins.txt“ nicht in den Papierkorb gelegt: Gestört."],
  ["move", "Verschieben", "„Eins.txt“ nicht verschoben: Gestört."],
  ["download", "Herunterladen", "Herunterladen von „Eins.txt“ fehlgeschlagen: Gestört."],
  ["copy", "Kopie erstellen", "Kopie von „Eins.txt“ fehlgeschlagen: Gestört."],
] as const;

for (const [request, action, text] of ONE)
  test(`„${action}“ that fails after leaving the folder is reported in the next one`, async ({
    page,
  }, testInfo) => {
    await openFolderWithFiles(page, testInfo);
    const release = await holdAnswers(page, ...REQUESTS[request], fail);
    await rowAction(page, "Eins.txt", action);
    if (request === "move") await moveAway(page);
    const focused = await leave(page);
    await release();
    await expect(alert(page)).toContainText(text);
    await expect(focused).toBeFocused();

    await alert(page).getByRole("button", { name: "Schließen" }).click();
    await expect(alert(page)).toHaveCount(0);
  });

const SEVERAL = [
  ["trash", "In den Papierkorb"],
  ["move", "Verschieben"],
  ["download", "Herunterladen"],
] as const;

for (const [request, action] of SEVERAL)
  test(`„${action}“ for several that fails after leaving the folder names them in the next one`, async ({
    page,
  }, testInfo) => {
    await openFolderWithFiles(page, testInfo);
    const release = await holdAnswers(page, ...REQUESTS[request], fail);
    for (const name of ["Eins.txt", "Zwei.txt"]) await row(page, name).getByRole("checkbox").check();
    await bar(page).getByRole("button", { name: action }).click();
    if (request === "move") await moveAway(page);
    const focused = await leave(page);
    await release();
    await expect(alert(page)).toContainText("„Eins.txt“, „Zwei.txt“: Gestört.");
    await expect(focused).toBeFocused();
  });

test("dragging several onto a folder that fails after leaving names them in the next list", async ({
  page,
}, testInfo) => {
  await openFolderWithFiles(page, testInfo);
  const release = await holdAnswers(page, ...REQUESTS.move, fail);
  for (const name of ["Eins.txt", "Zwei.txt"]) await row(page, name).getByRole("checkbox").check();
  await row(page, "Eins.txt").dragTo(row(page, "Ziel"));
  const focused = await leave(page);
  await release();
  await expect(alert(page)).toContainText("Nicht verschoben: „Eins.txt“, „Zwei.txt“: Gestört.");
  await expect(focused).toBeFocused();
});

test("a move that may have worked is taken back in the next list once the server refuses it", async ({
  page,
}, testInfo) => {
  await openFolderWithFiles(page, testInfo);
  const release = await holdAnswers(page, ...REQUESTS.move, (route) => route.abort());
  await rowAction(page, "Eins.txt", "Verschieben");
  await moveAway(page);
  await page.getByRole("link", { name: "Zuletzt", exact: true }).click();
  await expect(row(page, "Eins.txt")).toBeVisible();
  await release();
  const unsure = page.getByText("„Eins.txt“ ist vielleicht schon verschoben");
  await expect(unsure).toBeVisible();

  const refuse = await holdAnswers(page, ...REQUESTS.move, fail);
  await rowAction(page, "Eins.txt", "Verschieben");
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Ordner Ziel öffnen" }).click();
  await dialog.getByRole("button", { name: "Hierher verschieben" }).click();
  await refuse();
  await expect(dialog.getByRole("alert")).toContainText("Gestört.");
  await expect(unsure).toHaveCount(0);
});

test("who signs in afterwards in the same tab learns nothing of it", async ({ page }, testInfo) => {
  const ben = {
    ...credentialsFor(testInfo),
    name: "Ben Krämer",
    email: `ben-${testInfo.testId}@example.org`,
  };
  await signUp(page, ben);
  await page.context().clearCookies();
  await openFolderWithFiles(page, testInfo);
  const releaseTrash = await holdAnswers(page, ...REQUESTS.trash, fail);
  const releaseCopy = await holdAnswers(page, ...REQUESTS.copy, fail);
  await rowAction(page, "Eins.txt", "In den Papierkorb");
  await rowAction(page, "Zwei.txt", "Kopie erstellen");
  await page.getByRole("button", { name: "Abmelden" }).click();
  await expect(page.getByLabel("Passwort", { exact: true })).toBeVisible();
  const failed = (path: string) => page.waitForResponse((response) => response.url().endsWith(path));
  // Das eine scheitert vor Bens Anmeldung, das andere danach.
  const trashed = failed("/trash");
  await releaseTrash();
  await trashed;
  await page.getByLabel("E-Mail").fill(ben.email);
  await page.getByLabel("Passwort", { exact: true }).fill(ben.password);
  await page.getByRole("button", { name: "Anmelden", exact: true }).click();
  await expect(page.getByTestId("node-table-empty")).toBeVisible();
  const copied = failed("/copy");
  await releaseCopy();
  await copied;
  await page.waitForTimeout(500);
  await expect(alert(page)).toHaveCount(0);
});

test("what fails while a file is open waits for the next list", async ({ page }, testInfo) => {
  const own = await openFolderWithFiles(page, testInfo);
  const release = await holdAnswers(page, ...REQUESTS.trash, fail);
  await rowAction(page, "Eins.txt", "In den Papierkorb");
  await page.getByRole("link", { name: "Zwei.txt", exact: true }).click();
  await expect(page.getByTestId("text-editor")).toBeVisible();
  const answered = page.waitForResponse((response) => response.url().endsWith("/trash"));
  await release();
  await answered;
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(own);
  await expect(alert(page)).toContainText("„Eins.txt“ nicht in den Papierkorb gelegt: Gestört.");
});

test("several failures from before stand in one message", async ({ page }, testInfo) => {
  await openFolderWithFiles(page, testInfo);
  const release = await holdAnswers(page, ...REQUESTS.trash, fail);
  for (const name of ["Eins.txt", "Zwei.txt"]) await rowAction(page, name, "In den Papierkorb");
  await leave(page);
  await release();
  for (const name of ["Eins", "Zwei"])
    await expect(alert(page)).toContainText(`„${name}.txt“ nicht in den Papierkorb gelegt: Gestört.`);
  await alert(page).getByRole("button", { name: "Schließen" }).click();
  await expect(alert(page)).toHaveCount(0);
});

test("a failure from before that comes behind a dialog outlasts what succeeds in it", async ({
  page,
}, testInfo) => {
  await openFolderWithFiles(page, testInfo);
  const release = await holdAnswers(page, ...REQUESTS.trash, fail);
  await rowAction(page, "Eins.txt", "In den Papierkorb");
  await leave(page);
  await page.getByRole("button", { name: "Neuer Ordner" }).click();
  const answered = page.waitForResponse((response) => response.url().endsWith("/trash"));
  await release();
  await answered;
  await page.getByRole("dialog").getByLabel("Name des Ordners").fill("Neu hier");
  await page.getByRole("dialog").getByRole("button", { name: "Anlegen" }).click();
  await expect(row(page, "Neu hier")).toBeVisible();
  await expect(alert(page)).toContainText("„Eins.txt“ nicht in den Papierkorb gelegt: Gestört.");
});

test("a new folder and a renaming that fail after leaving are reported in the next list", async ({
  page,
}, testInfo) => {
  await openFolderWithFiles(page, testInfo);
  const releaseFolder = await holdAnswers(page, "POST", "**/api/folders", fail);
  const releaseRename = await holdAnswers(page, ...REQUESTS.move, fail);
  await page.getByRole("button", { name: "Neuer Ordner" }).click();
  await page.getByRole("dialog").getByLabel("Name des Ordners").fill("Später");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await rowAction(page, "Eins.txt", "Umbenennen");
  await page.getByRole("dialog").getByLabel("Neuer Name").fill("Anders.txt");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await page.getByRole("link", { name: "Zuletzt", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Zuletzt");
  await releaseFolder();
  await expect(alert(page)).toContainText("„Später“");
  await releaseRename();
  await expect(alert(page)).toContainText("„Eins.txt“");
  await expect(alert(page)).toContainText("„Später“");
});

test("emptying the trash that fails after leaving it is reported in the next list", async ({
  page,
}, testInfo) => {
  await openFolderWithFiles(page, testInfo);
  await rowAction(page, "Eins.txt", "In den Papierkorb");
  await expect(row(page, "Eins.txt")).toHaveCount(0);
  await page.getByRole("link", { name: "Papierkorb", exact: true }).click();
  const release = await holdAnswers(page, "DELETE", "**/api/trash", fail);
  await page.getByRole("button", { name: "Papierkorb leeren" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Papierkorb leeren" }).click();
  await page.getByRole("link", { name: "Zuletzt", exact: true }).click();
  await expect(row(page, "Zwei.txt")).toBeVisible();
  await release();
  await expect(alert(page)).toContainText("Papierkorb nicht geleert: Gestört.");
  // Die Stelle, zu der „Schließen“ führte, gibt es hier nicht: Der Fokus geht in die Liste.
  await alert(page).getByRole("button", { name: "Schließen" }).click();
  await expect(row(page, "Zwei.txt").getByRole("link")).toBeFocused();
});
