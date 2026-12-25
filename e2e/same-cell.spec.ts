import { type Browser, expect, type Page, type TestInfo, test } from "@playwright/test";
import {
  collectErrors,
  createFile,
  credentialsFor,
  expectEditorReady,
  openFileId,
  openOwnFolder,
  signIn,
  storedDocx,
} from "./app";
import { partXml } from "./docx";

/** Lässt jede Nachricht zwischen Engine und Relay so viele Millisekunden später ankommen. */
const slowDown = (page: Page, ms: number) =>
  page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => setTimeout(() => server.send(message), ms));
    server.onMessage((message) => setTimeout(() => socket.send(message), ms));
  });

/** In einem gemeinsamen Browser bekäme nur das vordere Fenster Tasten, und hier tippen beide zugleich. */
const openInOwnBrowser = async (own: Browser, url: string, delay: number, testInfo: TestInfo) => {
  const context = await own.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, credentialsFor(testInfo));
  await slowDown(page, delay);
  const errors = collectErrors(page);
  await page.goto(url);
  await expectEditorReady(page, errors);
  return page;
};

const goTo = async (page: Page, reference: string) => {
  const box = page.frameLocator('[data-testid="engine-frame"]').locator("#name-box");
  await box.fill(reference);
  await box.press("Enter");
};

/** Der Wert in der Kopie einer Seite, ohne die Auswahl zu bewegen (cell/model/Workbook.js getValue); nur für Tests. */
const valueAt = async (page: Page, reference: string): Promise<string> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate((cell) => {
    type Sheet = { getRange2(cell: string): { getValue(): string } };
    const { Asc } = window as unknown as { Asc: { editor: { wbModel: { getActiveWs(): Sheet } } } };
    return Asc.editor.wbModel.getActiveWs().getRange2(cell).getValue();
  }, reference);
};

for (const delay of [0, 100]) {
  test(`two people typing in one cell at once both see the first one's value, ${delay} ms each way (#390)`, async ({
    page,
    browser,
    baseURL,
  }, testInfo) => {
    await slowDown(page, delay);
    const errors = collectErrors(page);
    await openOwnFolder(page, testInfo);
    await createFile(page, "Tabelle", "Gemeinsam");
    await expectEditorReady(page, errors);
    const own = await browser.browserType().launch();
    try {
      const ben = await openInOwnBrowser(own, new URL(page.url(), baseURL).href, delay, testInfo);
      const people = [
        { who: page, text: "Anna" },
        { who: ben, text: "Ben" },
      ];
      for (const { who } of people) await goTo(who, "A1");
      await Promise.all(
        people.map(async ({ who, text }) => {
          await who.keyboard.type(text, { delay: 30 });
          await who.keyboard.press("Enter");
        }),
      );

      await expect(async () => {
        const [anna, bens] = await Promise.all(people.map(({ who }) => valueAt(who, "A1")));
        expect(["Anna", "Ben"]).toContain(anna);
        expect(bens).toBe(anna);
        const strings = partXml(await storedDocx(page, openFileId(page)), "xl/sharedStrings.xml");
        expect(strings.match(/Anna|Ben/g)).toEqual([anna]);
      }).toPass({ timeout: 30_000, intervals: [1_000] });

      // Wer abgelehnt wurde und einfach weitertippt, schreibt darunter, nicht über den fremden Wert.
      const kept = await valueAt(page, "A1");
      const refused = people.find(({ text }) => text !== kept);
      await refused?.who.keyboard.type("weiter", { delay: 30 });
      await refused?.who.keyboard.press("Enter");
      for (const { who } of people) {
        await expect.poll(() => valueAt(who, "A2"), { timeout: 15_000 }).toBe("weiter");
        expect(await valueAt(who, "A1")).toBe(kept);
      }

      // Auch die Zelle selbst kann er danach bearbeiten.
      for (const { who, text } of people) {
        await goTo(who, "A1");
        await who.keyboard.type(`${text} neu`);
        await who.keyboard.press("Enter");
        for (const other of people)
          await expect.poll(() => valueAt(other.who, "A1"), { timeout: 15_000 }).toBe(`${text} neu`);
      }
    } finally {
      await own.close();
    }
  });
}
