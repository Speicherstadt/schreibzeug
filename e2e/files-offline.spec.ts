import { expect, type Page, type TestInfo, test } from "@playwright/test";
import { createFolder, credentialsFor, row, rowAction, signUp, upload } from "./app";

/**
 * Ohne Netz sagt die Dateiverwaltung gleich, dass der Server nicht erreichbar ist, und nichts geht später
 * von selbst hinaus (#361): TanStack Query hielte die Änderung sonst zurück, bis das Netz wieder da ist
 * (api/files.ts, useFileMutation).
 */

const UNREACHABLE = "Der Server ist nicht erreichbar.";

/** Ein Ordner „Ablage“ und die Datei „hello.docx“ in zwei Versionen; gibt die Datei zurück. */
const openFiles = async (page: Page, testInfo: TestInfo) => {
  await signUp(page, credentialsFor(testInfo));
  await page.goto("/");
  await createFolder(page, "Ablage");
  await upload(page, "test-files/hello.docx", "hello.docx");
  const id = await row(page, "hello.docx").getAttribute("data-id");
  const bytes = await (await page.request.get(`/api/files/${id}/content`)).body();
  const saved = await page.request.put(`/api/files/${id}/content`, {
    data: bytes,
    headers: { "content-type": "application/octet-stream" },
  });
  expect(saved.ok(), await saved.text()).toBe(true);
  // Die Liste kennt sonst nur die erste Version.
  await page.reload();
  await expect(row(page, "hello.docx")).toBeVisible();
  return `${id}`;
};

const openTrash = async (page: Page, id: string) => {
  expect((await page.request.post(`/api/nodes/${id}/trash`)).ok()).toBe(true);
  await page.goto("/trash");
  await expect(row(page, "hello.docx")).toBeVisible();
};

const goOffline = async (page: Page) => {
  // Braucht einen Rechner mit Netz: Ist Chromium schon vorher offline, kommt kein `offline`.
  expect(await page.evaluate(() => navigator.onLine)).toBe(true);
  await page.context().setOffline(true);
  await page.waitForFunction(() => !navigator.onLine);
};

const goOnline = async (page: Page) => {
  await page.context().setOffline(false);
  await page.waitForFunction(() => navigator.onLine);
};

const press = (page: Page, name: string) => page.getByRole("button", { name, exact: true }).click();

type Case = {
  what: string;
  /** Was noch mit Netz geschieht, etwa den Dialog öffnen und ausfüllen. */
  prepare: (page: Page, id: string) => Promise<void>;
  act: (page: Page) => Promise<void>;
  says: string;
};

const CASES: Case[] = [
  {
    what: "renaming",
    prepare: async (page) => {
      await rowAction(page, "hello.docx", "Umbenennen");
      await page.getByLabel("Neuer Name").fill("anders.docx");
    },
    act: (page) => press(page, "Umbenennen"),
    says: UNREACHABLE,
  },
  {
    what: "moving",
    prepare: async (page) => {
      await rowAction(page, "hello.docx", "Verschieben");
      await press(page, "Ordner Ablage öffnen");
      await expect(page.getByText("Keine Unterordner")).toBeVisible();
    },
    act: (page) => press(page, "Hierher verschieben"),
    says: `Nicht verschoben: ${UNREACHABLE}`,
  },
  {
    what: "a new folder",
    prepare: async (page) => {
      await press(page, "Neuer Ordner");
      await page.getByLabel("Name des Ordners").fill("Neu hier");
    },
    act: (page) => press(page, "Anlegen"),
    says: UNREACHABLE,
  },
  {
    what: "a new file",
    prepare: async (page) => {
      await press(page, "Neu");
      await page.getByRole("menuitem", { name: "Textdatei" }).click();
      await page.getByLabel("Name der Textdatei").fill("Zettel");
    },
    act: (page) => press(page, "Anlegen und öffnen"),
    says: UNREACHABLE,
  },
  {
    what: "uploading",
    prepare: async () => {},
    act: (page) => page.getByTestId("upload-input").setInputFiles("test-files/hello.docx"),
    says: `hello.docx: ${UNREACHABLE}`,
  },
  {
    what: "copying",
    prepare: async () => {},
    act: (page) => rowAction(page, "hello.docx", "Kopie erstellen"),
    says: `Kopie von „hello.docx“ fehlgeschlagen: ${UNREACHABLE}`,
  },
  {
    what: "moving to the trash",
    prepare: async () => {},
    act: (page) => rowAction(page, "hello.docx", "In den Papierkorb"),
    says: `„hello.docx“ nicht in den Papierkorb gelegt: ${UNREACHABLE}`,
  },
  {
    what: "restoring from the trash",
    prepare: openTrash,
    act: (page) => press(page, "hello.docx wiederherstellen"),
    says: `„hello.docx“ nicht wiederhergestellt: ${UNREACHABLE}`,
  },
  {
    what: "deleting for good",
    prepare: async (page, id) => {
      await openTrash(page, id);
      await press(page, "hello.docx endgültig löschen");
    },
    act: (page) => press(page, "Endgültig löschen"),
    says: `„hello.docx“ nicht gelöscht: ${UNREACHABLE}`,
  },
  {
    what: "emptying the trash",
    prepare: async (page, id) => {
      await openTrash(page, id);
      await press(page, "Papierkorb leeren");
    },
    act: (page) => page.getByRole("dialog").getByRole("button", { name: "Papierkorb leeren" }).click(),
    says: UNREACHABLE,
  },
  {
    what: "restoring a version in the dialog",
    prepare: async (page) => {
      await rowAction(page, "hello.docx", "Versionen");
      await expect(page.locator('[data-version="1"]')).toBeVisible();
    },
    act: (page) => press(page, "Version 1 wiederherstellen"),
    says: UNREACHABLE,
  },
  {
    what: "restoring a version in the editor",
    prepare: async (page, id) => {
      await page.goto(`/edit/${id}?version=1`);
      await expect(page.getByRole("region", { name: "Ältere Version" })).toBeVisible();
      await expect(page.getByTestId("editor-status")).toHaveAttribute("data-status", "ready", {
        timeout: 90_000,
      });
    },
    act: (page) =>
      page
        .getByRole("region", { name: "Ältere Version" })
        .getByRole("button", { name: "Wiederherstellen" })
        .click(),
    says: UNREACHABLE,
  },
];

for (const { what, prepare, act, says } of CASES)
  test(`without a network ${what} says so, and nothing is sent later`, async ({ page }, testInfo) => {
    const id = await openFiles(page, testInfo);
    await prepare(page, id);
    await goOffline(page);
    const unhandled: string[] = [];
    page.on("pageerror", (error) => unhandled.push(error.message));
    await act(page);
    await expect.soft(page.getByRole("alert").filter({ hasText: says })).toBeVisible({ timeout: 3_000 });
    const dialog = page.getByRole("dialog");
    if (await dialog.count()) {
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
    }
    const sent: string[] = [];
    page.on("request", (request) => {
      const { pathname } = new URL(request.url());
      if (request.method() !== "GET" && /^\/api\/(nodes|files|folders|trash)/.test(pathname))
        sent.push(`${request.method()} ${pathname}`);
    });
    await goOnline(page);
    // Auf eine Anfrage, die nicht kommen soll, lässt sich nur eine Weile warten.
    await page.waitForTimeout(2_000);
    expect(sent).toEqual([]);
    expect(unhandled).toEqual([]);
  });

test("what was typed stays, and once the network is back it works", async ({ page }, testInfo) => {
  await openFiles(page, testInfo);
  await rowAction(page, "hello.docx", "Umbenennen");
  const name = page.getByLabel("Neuer Name");
  await name.fill("anders.docx");
  await goOffline(page);
  await press(page, "Umbenennen");
  await expect(page.getByRole("alert")).toHaveText(UNREACHABLE, { timeout: 3_000 });
  await expect(name).toHaveValue("anders.docx");
  await goOnline(page);
  await press(page, "Umbenennen");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(row(page, "anders.docx")).toBeVisible();
  await expect(row(page, "hello.docx")).toHaveCount(0);
});

test("the chosen folder stays, and once the network is back the file goes there", async ({
  page,
}, testInfo) => {
  await openFiles(page, testInfo);
  await rowAction(page, "hello.docx", "Verschieben");
  await press(page, "Ordner Ablage öffnen");
  await expect(page.getByText("Keine Unterordner")).toBeVisible();
  await goOffline(page);
  await press(page, "Hierher verschieben");
  await expect(page.getByRole("alert")).toHaveText(`Nicht verschoben: ${UNREACHABLE}`, { timeout: 3_000 });
  await expect(page.getByTestId("move-target")).toHaveText("Ablage");
  await goOnline(page);
  await press(page, "Hierher verschieben");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(row(page, "hello.docx")).toHaveCount(0);
  await page.getByRole("link", { name: "Ablage", exact: true }).click();
  await expect(row(page, "hello.docx")).toBeVisible();
});

test("with the server gone but the network up, a failure does not wait for the lists", async ({
  page,
}, testInfo) => {
  await openFiles(page, testInfo);
  await rowAction(page, "hello.docx", "Umbenennen");
  await page.getByLabel("Neuer Name").fill("anders.docx");
  await page.route("**/api/**", (route) => route.abort("connectionrefused"));
  await press(page, "Umbenennen");
  await expect(page.getByRole("alert")).toHaveText(UNREACHABLE, { timeout: 3_000 });
});

test("a folder opened without a network waits and loads once it is back", async ({ page }, testInfo) => {
  await openFiles(page, testInfo);
  await goOffline(page);
  await page.getByRole("link", { name: "Ablage", exact: true }).click();
  // Länger als die drei Versuche, nach denen eine Abfrage sonst aufgibt (1 + 2 + 4 s).
  await page.waitForTimeout(9_000);
  await goOnline(page);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Ablage", { timeout: 5_000 });
});
