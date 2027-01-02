import { expect, type Page } from "@playwright/test";
import {
  collectErrors,
  expectEditorReady,
  goOffline,
  openAs,
  openFileId,
  openOwnFolder,
  pauseTyping,
  save,
  typeOn,
} from "./app";
import { countSaves, expectFailed, failEngine } from "./engine-failure";
import {
  browserBack,
  clickBack,
  leaveDialog,
  NOTE,
  SHEET,
  SLIDES,
  status,
  storedNote,
  typeNote,
  typeWord,
  WORD,
} from "./leave";
import { goTo } from "./sheet";
import { test } from "./test";

/** Lässt sich beim Verlassen nicht speichern, fragt ein Dialog: bleiben oder ohne Speichern gehen (#323). */

const stay = (page: Page) => leaveDialog(page).getByRole("button", { name: "Bleiben" });
const leaveAnyway = (page: Page) =>
  leaveDialog(page).getByRole("button", { name: "Ohne Speichern schließen" });
const inFolder = (page: Page) => page.getByRole("button", { name: "Neuer Ordner" });

const isUpload = (method: string) => method === "PUT";
/** Der Server nimmt keine Version mehr an, bis das Ergebnis gerufen wird. */
const refuseUploads = async (page: Page) => {
  const server = { refuses: true };
  await page.route("**/content*", (route) =>
    server.refuses && isUpload(route.request().method())
      ? route.fulfill({ status: 500, json: { kind: "storage", message: "Kein Platz mehr." } })
      : route.fallback(),
  );
  return () => {
    server.refuses = false;
  };
};
/** Der Server antwortet auf keine Version, bis das Ergebnis gerufen wird. */
const holdUploads = async (page: Page) => {
  const gate = Promise.withResolvers<void>();
  await page.route("**/content*", async (route) => {
    if (isUpload(route.request().method())) await gate.promise;
    await route.fallback();
  });
  return gate.resolve;
};

for (const editor of [WORD, NOTE])
  test(`${editor.name}, der Server lehnt ab, bleiben oder ohne Speichern gehen, mit der Tastatur`, async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await editor.open(page);
    const fileId = openFileId(page);
    const accept = await refuseUploads(page);
    await editor.type(page);
    await clickBack(page);

    // Der Fokus beginnt auf keiner Antwort: Wer weitertippt, gäbe sie sonst (#795). Escape heißt „Bleiben“.
    await expect(leaveDialog(page)).toBeFocused();
    await typeOn(page);
    await expect(leaveDialog(page)).toBeVisible();
    await pauseTyping(page);
    await page.keyboard.press("Tab");
    await expect(stay(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(leaveDialog(page)).toHaveCount(0);
    await browserBack(page);
    await expect(leaveDialog(page)).toBeFocused();
    await pauseTyping(page);
    await page.keyboard.press("Escape");
    await expect(leaveDialog(page)).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/edit/${fileId}`));
    await expect(status(page)).toHaveAttribute("data-modified", "true");

    // Der Text ist noch da und lässt sich speichern, sobald der Server wieder will.
    accept();
    await save(page);
    expect(await editor.stored(page, fileId)).toContain("Neu");

    const again = await refuseUploads(page);
    await (editor === WORD ? typeWord(page, "Verworfen") : typeNote(page, "Verworfen"));
    await clickBack(page);
    await expect(leaveDialog(page)).toBeFocused();
    await pauseTyping(page);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(leaveAnyway(page)).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(inFolder(page)).toBeVisible();
    again();
    expect(await editor.stored(page, fileId)).not.toContain("Verworfen");
  });

test("Dauert das Speichern, steht „Speichert …“ da, dann fragt der Dialog, und mit der Antwort geht es weiter", async ({
  page,
}, testInfo) => {
  await openOwnFolder(page, testInfo);
  await NOTE.open(page);
  const fileId = openFileId(page);
  const answer = await holdUploads(page);
  await NOTE.type(page);
  await clickBack(page);
  await expect(status(page)).toHaveText("Speichert …");
  await expect(leaveDialog(page)).toHaveCount(0);
  await expect(leaveDialog(page)).toBeVisible({ timeout: 15_000 });
  await expect(leaveDialog(page)).toContainText("dauert länger");
  answer();
  await expect(inFolder(page)).toBeVisible();
  expect(await storedNote(page, fileId)).toBe("Neu");
});

/** Mehrmals „Zurück“ in einem Zug, wie wenn der Browser beim Speichern kurz steht. */
for (const steps of [
  [-1, -1, -1],
  [-2, -1],
])
  test(`Schnell hintereinander ${steps.join(", ")} im Verlauf: Die Adresse bleibt beim Dokument`, async ({
    page,
  }, testInfo) => {
    await openOwnFolder(page, testInfo);
    await NOTE.open(page);
    const address = page.url();
    const accept = await refuseUploads(page);
    await NOTE.type(page);
    await page.evaluate((all) => all.forEach((step) => void history.go(step)), steps);
    await expect(leaveDialog(page)).toBeFocused();
    await expect(page).toHaveURL(address);
    await stay(page).click();
    accept();
    await browserBack(page);
    await expect(inFolder(page)).toBeVisible();
    await page.evaluate(() => history.forward());
    await expect(page).toHaveURL(address);
  });

test("Ohne Netz fragt der Dialog, und man kommt hinaus", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await NOTE.open(page);
  await NOTE.type(page);
  // Der Ordner ist nicht mehr frisch: Ohne Netz darf auch die Frage nach ihm niemanden festhalten.
  await save(page);
  await page.waitForTimeout(10_500);
  await goOffline(page);
  await typeNote(page, "Offline");
  await clickBack(page);
  await leaveAnyway(page).click();
  await expect(page).toHaveURL(/\/folders\//);
});

test("Nach einem Ausfall der Engine speichert das Verlassen nichts und fragt", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await WORD.open(page);
  const saves = countSaves(page);
  await WORD.type(page);
  await failEngine(page);
  await expectFailed(page);
  await clickBack(page);
  await leaveAnyway(page).click();
  await expect(inFolder(page)).toBeVisible();
  expect(saves).toEqual([]);
});

test("Hat jemand anderes die Notiz gespeichert, fragt nur der Dialog dazu", async ({ page }, testInfo) => {
  await openOwnFolder(page, testInfo);
  await NOTE.open(page);
  const fileId = openFileId(page);
  const elsewhere = await page.request.put(`/api/files/${fileId}/content`, { data: "Von nebenan" });
  expect(elsewhere.ok()).toBe(true);
  await NOTE.type(page);
  await clickBack(page);
  const conflict = page.getByRole("dialog", { name: "Inzwischen geändert" });
  await expect(conflict).toBeVisible();
  await expect(leaveDialog(page)).toHaveCount(0);
  await pauseTyping(page);
  await page.keyboard.press("Escape");
  await expect(conflict).toHaveCount(0);
  // Der Konflikt bleibt: Noch einmal gehen heißt ohne Speichern gehen.
  await clickBack(page);
  await leaveAnyway(page).click();
  await expect(inFolder(page)).toBeVisible();
  expect(await storedNote(page, fileId)).toBe("Von nebenan");
});

for (const editor of [WORD, SHEET, SLIDES])
  test(`${editor.name}, langsames Relay, der Text bleibt, auch wenn danach jemand anderes speichert`, async ({
    page,
    browser,
  }, testInfo) => {
    // Jede Antwort des Relays kommt später, wie bei einer langsamen Verbindung (#545).
    const net = { delay: 0 };
    await page.routeWebSocket(/\/api\/collab\//, (socket) => {
      const server = socket.connectToServer();
      server.onMessage((data) => void setTimeout(() => socket.send(data), net.delay));
    });
    await openOwnFolder(page, testInfo);
    await editor.open(page);
    const fileId = openFileId(page);
    const { page: other } = await openAs(browser, page.url(), testInfo);
    await expectEditorReady(other, collectErrors(other));

    net.delay = 1_000;
    await page.bringToFront();
    await editor.type(page);
    await clickBack(page);
    await expect(page.getByTestId("engine-frame")).toHaveCount(0);
    expect(await editor.stored(other, fileId)).toContain("Neu");

    await other.bringToFront();
    // Eine andere Stelle, damit der Text der ersten Person nicht überschrieben wird.
    if (editor === SHEET) {
      await goTo(other, "C3");
      await other.keyboard.type("Andere");
      await other.keyboard.press("Enter");
    } else if (editor === WORD) await typeWord(other, "Andere");
    else {
      await editor.type(other);
      await other.keyboard.type("Andere");
    }
    await save(other);
    const text = await editor.stored(other, fileId);
    expect(text).toContain("Andere");
    expect(text).toContain("Neu");
  });
