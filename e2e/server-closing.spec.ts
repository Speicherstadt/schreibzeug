import { join } from "node:path";
import { expect, type Page, type WebSocketRoute } from "@playwright/test";
import { collectErrors, expectEditorReady, openFileId, openOwnFolder, storedXml, upload } from "./app";
import { paragraphTexts } from "./docx";
import { click, isInField, openField } from "./pdf-page";
import { goTo } from "./sheet";
import { test } from "./test";

const helloDocx = join(import.meta.dirname, "../test-files/hello.docx");

/**
 * Der Test kündigt das Ende an wie das Relay (apps/server collab/closing.ts) und trennt dann. Den Server
 * selbst beendet apps/server/test/shutdown.test.ts: Hier teilen ihn sich alle Tests.
 */
test("vor einem Neustart speichert der Editor sofort, sagt ihn an und kommt danach zurück (#143)", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  const links: WebSocketRoute[] = [];
  const server = { away: false };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    if (server.away) return void socket.close();
    socket.connectToServer();
    links.push(socket);
  });
  await openOwnFolder(page, testInfo);
  await upload(page, helloDocx, "hello.docx");
  await page.getByRole("link", { name: "hello.docx", exact: true }).click();
  await expectEditorReady(page, errors);
  const fileId = openFileId(page);
  const status = page.getByTestId("editor-status");

  await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
  await page.keyboard.press("Control+Home");
  await page.keyboard.type("Kurz davor. ");
  await expect(status).toHaveText("Noch nicht gespeichert");

  // Wie der Server: Er beantwortet das letzte Speichern noch, danach ist er weg.
  const link = links.at(-1) as WebSocketRoute;
  await page.route(/\/api\//, async (route) => {
    if (server.away) return route.abort();
    if (route.request().method() !== "PUT") return route.continue();
    const response = await route.fetch();
    server.away = true;
    await route.fulfill({ response });
    await link.close({ code: 1001 });
  });
  link.send(JSON.stringify({ type: "schreibzeug:closing", saveAfter: 0 }));
  // Früher als die drei Sekunden, nach denen er von selbst speichert.
  await expect(status).toHaveText("Server startet neu …", { timeout: 2_900 });
  await expect(page.getByTestId("save-notice")).toHaveText("Server wird neu gestartet, verbindet neu …");

  server.away = false;
  await expect(status).toHaveText("Gespeichert");
  await expect(status).toHaveAttribute("data-connected", "true");
  expect(paragraphTexts(await storedXml(page, fileId)).join("|")).toContain("Kurz davor. Hallo Schreibzeug");
  // Ein Speichern reicht: Nach der Rückkehr entsteht keine zweite Version mit demselben Inhalt.
  expect(await (await page.request.get(`/api/files/${fileId}/versions`)).json()).toHaveLength(2);
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});

const typeCell = async (page: Page) => {
  await goTo(page, "A1");
  await page.keyboard.type("Miete");
  await page.keyboard.press("Enter");
};
const typeTitle = async (page: Page) => {
  const frame = page.getByTestId("engine-frame");
  const box = await frame.boundingBox();
  if (!box) throw new Error("The engine frame is not visible.");
  // In den Titel, rechts von der Folienliste.
  await frame.click({ position: { x: 260 + (box.width - 260) / 2, y: box.height * 0.4 } });
  await page.keyboard.press("End");
  await page.keyboard.type("Neu");
};
/** Füllt ein Feld aus und verlässt es: Solange es offen ist, wartet das Speichern. */
const fillField = async (page: Page) => {
  await openField(page, { name: "name", at: [240, 716] });
  await page.keyboard.type("Tristan");
  await expect(async () => {
    await click(page, [500, 500]);
    expect(await isInField(page)).toBe(false);
  }).toPass({ timeout: 10_000 });
};

// Den Text prüft der Test oben; hier geht es darum, dass die Bitte auch in den anderen Editoren ankommt.
for (const [kind, name, change] of [
  ["Eine Tabelle", "umsatz.xlsx", typeCell],
  ["Eine Präsentation", "vortrag.pptx", typeTitle],
  ["Ein PDF", "formular.pdf", fillField],
] as const)
  test(`${kind} speichert vor einem Neustart auf die Bitte des Servers (#143)`, async ({
    page,
  }, testInfo) => {
    const links: WebSocketRoute[] = [];
    await page.routeWebSocket(/\/api\/collab\//, (socket) => {
      socket.connectToServer();
      links.push(socket);
    });
    await openOwnFolder(page, testInfo);
    await upload(page, join(import.meta.dirname, "../test-files", name), name);
    await page.getByRole("link", { name, exact: true }).click();
    await expectEditorReady(page, collectErrors(page));
    const status = page.getByTestId("editor-status");

    // Nach einem Fehlschlag versucht es der Editor von selbst erst nach 15 Sekunden wieder.
    const isPut = (request: { method: () => string }) => request.method() === "PUT";
    await page.route("**/content", (route) =>
      isPut(route.request()) ? route.fulfill({ status: 503 }) : route.continue(),
    );
    await change(page);
    await expect(status).toHaveText("Nicht gespeichert");
    await page.unroute("**/content");

    const saved = page.waitForRequest(isPut, { timeout: 10_000 });
    links.at(-1)?.send(JSON.stringify({ type: "schreibzeug:closing", saveAfter: 0 }));
    await saved;
    await expect(status).toHaveText("Gespeichert");
  });
