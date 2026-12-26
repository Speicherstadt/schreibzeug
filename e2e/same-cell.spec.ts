import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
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
import { test } from "./test";

/** Was geschieht, sobald die Engine einer Seite nach einer Sperre fragt. */
const onLockAsked = new WeakMap<Page, () => void>();
const lockAsked = (page: Page) => new Promise<void>((resolve) => onLockAsked.set(page, resolve));

/** Lässt jede Nachricht zwischen Engine und Relay so viele Millisekunden später ankommen. */
const slowDown = (page: Page, ms: number) =>
  page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      if ((JSON.parse(String(message)) as { type?: string }).type === "getLock") onLockAsked.get(page)?.();
      setTimeout(() => server.send(message), ms);
    });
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

type Sheet = { getRange2(cell: string): { getValue(): string } };
type EngineWindow = { Asc: { editor: { canSave: boolean; wbModel: { getActiveWs(): Sheet } } } };

const engineOf = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame;
};

/** Der Wert in der Kopie einer Seite, ohne die Auswahl zu bewegen (cell/model/Workbook.js getValue); nur für Tests. */
const valueAt = async (page: Page, reference: string): Promise<string> =>
  (await engineOf(page)).evaluate(
    (cell) => (window as unknown as EngineWindow).Asc.editor.wbModel.getActiveWs().getRange2(cell).getValue(),
    reference,
  );

/** Während die Engine speichert, überhört sie Strg+Z (cell/view/WorkbookView.js `undo`). */
const saveEnded = async (page: Page) => {
  const engine = await engineOf(page);
  await expect
    .poll(() => engine.evaluate(() => (window as unknown as EngineWindow).Asc.editor.canSave))
    .toBe(true);
};

/** Zwei Personen in einer neuen Tabelle, jede in ihrem eigenen Browser. */
const withTwoPeople = async (
  { page, browser, baseURL }: { page: Page; browser: Browser; baseURL: string | undefined },
  { delay, bensDelay = delay, testInfo }: { delay: number; bensDelay?: number; testInfo: TestInfo },
  run: (ben: Page) => Promise<void>,
) => {
  await slowDown(page, delay);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Gemeinsam");
  await expectEditorReady(page, errors);
  const own = await browser.browserType().launch();
  try {
    await run(await openInOwnBrowser(own, new URL(page.url(), baseURL).href, bensDelay, testInfo));
  } finally {
    await own.close();
  }
};

/** Tippt Werte untereinander wie eine Person, ohne auf das Blatt zu warten. */
const typeDown = async (person: Page, texts: string[], delay: number, key = "Enter") => {
  for (const text of texts) {
    await person.keyboard.type(text, { delay });
    await person.keyboard.press(key);
    await person.waitForTimeout(delay);
  }
};

for (const delay of [0, 100]) {
  test(`two people typing in one cell at once both see the first one's value, ${delay} ms each way (#390)`, async ({
    page,
    browser,
    baseURL,
  }, testInfo) => {
    await withTwoPeople({ page, browser, baseURL }, { delay, testInfo }, async (ben) => {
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
    });
  });
}

/** Anna beginnt zuerst; Ben tippt weiter, bevor er erfährt, dass seine erste Zelle abgelehnt ist. */
test("whoever is refused keeps what they type into the next cells meanwhile, on a slow line (#390)", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(180_000);
  await withTwoPeople({ page, browser, baseURL }, { delay: 150, bensDelay: 250, testInfo }, async (ben) => {
    const expectCells = async (cells: Record<string, string>) => {
      for (const who of [page, ben])
        for (const [cell, text] of Object.entries(cells))
          await expect
            .poll(() => valueAt(who, cell), {
              message: `${who === ben ? "Ben" : "Anna"} ${cell}`,
              timeout: 15_000,
            })
            .toBe(text);
    };
    const inOneCell = async (cell: string, meanwhile: () => Promise<void>) => {
      for (const who of [page, ben]) await goTo(who, cell);
      await page.waitForTimeout(1_500);
      // Ben fragt nach Anna, und seine Leitung ist langsamer: So kommt ihre Frage sicher zuerst an.
      await Promise.all([lockAsked(page).then(meanwhile), typeDown(page, ["7"], 30)]);
      // Bis beide Antworten da sind; ein verlorenes Zeichen fiele sonst erst danach auf.
      await page.waitForTimeout(2_000);
    };

    // Im normalen Takt und ohne Pause.
    await inOneCell("A1", () => typeDown(ben, ["8", "12", "13"], 120));
    await expectCells({ A1: "7", A2: "12", A3: "13" });
    await inOneCell("B1", () => typeDown(ben, ["Ben", "zwei", "drei"], 20));
    await expectCells({ B1: "7", B2: "zwei", B3: "drei" });

    // Während die Absage kommt, ist eine Formel offen.
    await inOneCell("G1", () => typeDown(ben, ["8", "=G1*2"], 60));
    await expectCells({ G1: "7", G2: "14" });

    // Danach nimmt Rückgängig nur den eigenen letzten Wert zurück.
    await inOneCell("H1", () => typeDown(ben, ["8", "12"], 60));
    await expectCells({ H1: "7", H2: "12" });
    await saveEnded(ben);
    await ben.keyboard.press("ControlOrMeta+z");
    await expectCells({ H1: "7", H2: "" });

    // Ben löscht K1 und schreibt gleich in K2 weiter, wo Anna schon ist: Nur K2 wird abgelehnt.
    await goTo(page, "K1");
    await typeDown(page, ["alt"], 30);
    await expectCells({ K1: "alt" });
    await goTo(page, "K2");
    await goTo(ben, "K1");
    await page.waitForTimeout(1_500);
    await Promise.all([
      lockAsked(page).then(async () => {
        for (const key of ["Delete", "ArrowDown", "8"]) await ben.keyboard.press(key);
      }),
      typeDown(page, ["7"], 30),
    ]);
    await expectCells({ K1: "", K2: "7" });

    // Zuletzt nach rechts: Nach einer Reihe mit Tab geht Enter in deren erste Spalte zurück.
    await inOneCell("D1", () => typeDown(ben, ["8", "12", "13"], 60, "Tab"));
    await expectCells({ D1: "7", E1: "12", F1: "13" });
  });
});
