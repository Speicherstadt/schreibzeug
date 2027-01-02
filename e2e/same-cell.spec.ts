import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import {
  collectErrors,
  createFile,
  credentialsFor,
  expectEditorReady,
  openFileId,
  openOwnFolder,
  save,
  signIn,
  storedDocx,
} from "./app";
import { partXml } from "./docx";
import { test } from "./test";

/** Was geschieht, sobald die Engine einer Seite nach einer Sperre fragt. */
const onLockAsked = new WeakMap<Page, () => void>();
const lockAsked = (page: Page) => new Promise<void>((resolve) => onLockAsked.set(page, resolve));

/** Was geschieht, sobald das Relay einer Seite eine Sperre gibt; sie selbst erfährt es erst nach ihrer Verzögerung. */
const onLockGiven = new WeakMap<Page, () => void>();
const lockGiven = (page: Page) => new Promise<void>((resolve) => onLockGiven.set(page, resolve));

/** Lässt jede Nachricht zwischen Engine und Relay so viele Millisekunden später ankommen. */
const slowDown = async (page: Page, ms: number) => {
  const line = { delay: ms, held: null as (() => void)[] | null, gate: Promise.resolve() };
  const later = (deliver: () => void) =>
    line.held ? line.held.push(deliver) : setTimeout(deliver, line.delay);
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      if ((JSON.parse(String(message)) as { type?: string }).type === "getLock") onLockAsked.get(page)?.();
      later(() => void line.gate.then(() => server.send(message)));
    });
    server.onMessage((message) => {
      if ((JSON.parse(String(message)) as { type?: string }).type === "getLock") onLockGiven.get(page)?.();
      later(() => socket.send(message));
    });
  });
  return {
    setDelay: (next: number) => {
      line.delay = next;
    },
    /** Was diese Seite schickt, erreicht das Relay erst nach `gate`, und frühestens nach der Verzögerung. */
    sendAfter: (gate: Promise<void>) => {
      line.gate = gate;
    },
    /** Ab jetzt kommt in keiner Richtung etwas an, bis `release`. */
    hold: () => {
      line.held = [];
    },
    release: () => {
      const held = line.held ?? [];
      line.held = null;
      for (const deliver of held) deliver();
    },
  };
};
type Line = Awaited<ReturnType<typeof slowDown>>;

/** In einem gemeinsamen Browser bekäme nur das vordere Fenster Tasten, und hier tippen beide zugleich. */
const openInOwnBrowser = async (own: Browser, url: string, delay: number, testInfo: TestInfo) => {
  const context = await own.newContext({ viewport: { width: 1280, height: 900 } });
  const page = await context.newPage();
  await signIn(page, credentialsFor(testInfo));
  const line = await slowDown(page, delay);
  const errors = collectErrors(page);
  await page.goto(url);
  await expectEditorReady(page, errors);
  return { page, line };
};

const goTo = async (page: Page, reference: string) => {
  const box = page.frameLocator('[data-testid="engine-frame"]').locator("#name-box");
  await box.fill(reference);
  await box.press("Enter");
};

type Sheet = { getRange2(cell: string): { getValue(): string } };
type EngineWindow = {
  Asc: { editor: { canSave: boolean; wbModel: { getActiveWs(): Sheet } } };
  AscCommon: { History: { Have_Changes(): boolean } };
};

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

/** Ob alles Eigene gesendet und das Speichern beendet ist (cell/model/History.js `Have_Changes`). */
const isSent = async (page: Page) =>
  (await engineOf(page)).evaluate(() => {
    const { Asc, AscCommon } = window as unknown as EngineWindow;
    return Asc.editor.canSave && !AscCommon.History.Have_Changes();
  });

/** Zwei Personen in einer neuen Tabelle, jede in ihrem eigenen Browser. */
const withTwoPeople = async (
  { page, browser, baseURL }: { page: Page; browser: Browser; baseURL: string | undefined },
  { delay, bensDelay = delay, testInfo }: { delay: number; bensDelay?: number; testInfo: TestInfo },
  run: (ben: Page, lines: { anna: Line; ben: Line }) => Promise<void>,
) => {
  const anna = await slowDown(page, delay);
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Gemeinsam");
  await expectEditorReady(page, errors);
  const own = await browser.browserType().launch();
  try {
    const ben = await openInOwnBrowser(own, new URL(page.url(), baseURL).href, bensDelay, testInfo);
    await run(ben.page, { anna, ben: ben.line });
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
  const pace = { delay: 150, bensDelay: 250, testInfo };
  await withTwoPeople({ page, browser, baseURL }, pace, async (ben, lines) => {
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
    /**
     * Anna tippt eine 7, und Ben legt los, sobald sie nach der Zelle fragt. Seine Frage wartet, bis das Relay ihr die
     * Zelle gegeben hat. Seine langsamere Leitung allein sichert das nicht: Danach geht jede Nachricht noch durch den
     * Browser, und unter Last überholte seine Frage dort ihre. Dann gilt zu Recht sein Wert.
     */
    const annaAsksFirst = async (meanwhile: () => Promise<void>) => {
      const asked = lockAsked(page);
      lines.ben.sendAfter(asked.then(() => lockGiven(page)));
      await Promise.all([asked.then(meanwhile), typeDown(page, ["7"], 30)]);
    };
    const inOneCell = async (cell: string, meanwhile: () => Promise<void>) => {
      for (const who of [page, ben]) await goTo(who, cell);
      await page.waitForTimeout(1_500);
      await annaAsksFirst(meanwhile);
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
    await annaAsksFirst(async () => {
      for (const key of ["Delete", "ArrowDown", "8"]) await ben.keyboard.press(key);
    });
    await expectCells({ K1: "", K2: "7" });

    // Zuletzt nach rechts: Nach einer Reihe mit Tab geht Enter in deren erste Spalte zurück.
    await inOneCell("D1", () => typeDown(ben, ["8", "12", "13"], 60, "Tab"));
    await expectCells({ D1: "7", E1: "12", F1: "13" });
  });
});

/** Was in der gespeicherten Datei in einer Zelle steht, die nur eine Zahl haben kann. */
const storedNumber = async (page: Page, cell: string): Promise<string> => {
  const xml = partXml(await storedDocx(page, openFileId(page)), "xl/worksheets/sheet1.xml");
  return new RegExp(`<c r="${cell}"[^>]*><v>([^<]*)</v>`).exec(xml)?.[1] ?? "";
};

/** Ben tippt, sobald das Relay Annas Sperre vergeben hat; je nach Leitung ist sie fertig, bevor er fragt. */
test("two people see the same value, however late the second one asks for the cell (#783)", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(120_000);
  const races = [
    { cell: "A1", delays: [10, 100], key: "7" },
    { cell: "B1", delays: [10, 250], key: "7" },
    { cell: "C1", delays: [50, 250], key: "7" },
    { cell: "D1", delays: [0, 400], key: "7" },
    { cell: "E1", delays: [150, 250], key: "7" },
    { cell: "F1", delays: [20, 20], key: "7" },
    { cell: "G1", delays: [50, 50], key: "7" },
    { cell: "H1", delays: [10, 50], key: "Delete" },
  ] as const;
  await withTwoPeople({ page, browser, baseURL }, { delay: 0, testInfo }, async (ben, lines) => {
    await goTo(page, "A1");
    await typeDown(
      page,
      races.map(() => "1"),
      20,
      "Tab",
    );
    await expect.poll(() => valueAt(ben, "H1")).toBe("1");
    for (const { cell, delays, key } of races) {
      for (const who of [page, ben]) await goTo(who, cell);
      await saveEnded(page);
      lines.anna.setDelay(delays[0]);
      lines.ben.setDelay(delays[1]);
      const bens = lockGiven(page).then(() => typeDown(ben, ["8"], 0));
      await page.keyboard.press(key);
      if (key !== "Delete") await page.keyboard.press("Enter");
      await bens;
      // Bis beide Antworten da sind und beide gespeichert haben; danach änderte sich nichts mehr.
      await page.waitForTimeout(2_500);
      for (const line of [lines.anna, lines.ben]) line.setDelay(0);
    }
    for (const { cell, delays, key } of races) {
      const anna = await valueAt(page, cell);
      const message = `${cell}, ${delays.join(" / ")} ms, ${key}`;
      expect(["7", "8", ""], message).toContain(anna);
      await expect.poll(() => valueAt(ben, cell), { message }).toBe(anna);
    }
    await save(page);
    for (const { cell } of races) expect(await storedNumber(page, cell), cell).toBe(await valueAt(ben, cell));
  });
});

/** Anna ist fertig und gespeichert, bevor Bens Frage beim Relay ankommt; er weiß davon noch nichts. */
test("whoever asks for a cell after the other one finished sees their value, whatever they do there (#783)", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  test.setTimeout(120_000);
  await withTwoPeople({ page, browser, baseURL }, { delay: 0, testInfo }, async (ben, lines) => {
    const press = async (who: Page, ...keys: string[]) => {
      for (const key of keys) await who.keyboard.press(key);
    };
    const expectCells = async (cells: Record<string, string>) => {
      for (const who of [page, ben])
        for (const [cell, text] of Object.entries(cells))
          await expect
            .poll(() => valueAt(who, cell), { message: `${who === ben ? "Ben" : "Anna"} ${cell}` })
            .toBe(text);
    };
    const annaFirst = async (cell: string, annas: string[], bens: string[], range = cell) => {
      await goTo(page, cell);
      await goTo(ben, range);
      for (const who of [page, ben]) await saveEnded(who);
      lines.ben.hold();
      await press(page, ...annas);
      await expect.poll(() => isSent(page)).toBe(true);
      await press(ben, ...bens);
      lines.ben.release();
      // Bis Bens Editor geantwortet und gesendet hat, was er für seines hält.
      await ben.waitForTimeout(1_500);
    };
    for (const column of ["A", "B", "C", "D", "E"]) {
      await goTo(page, `${column}1`);
      await typeDown(page, ["1", "2"], 20);
    }
    await expectCells({ A1: "1", E2: "2" });

    // Was er in die nächste Zelle tippt, behält er.
    await annaFirst("A1", ["7", "Enter"], ["8", "Enter", "9", "Enter"]);
    await expectCells({ A1: "7", A2: "9" });
    await annaFirst("B1", ["Delete"], ["8", "Enter"]);
    await expectCells({ B1: "", B2: "2" });
    await annaFirst("C1", ["7", "Enter"], ["Delete"], "C1:C2");
    await expectCells({ C1: "7", C2: "2" });

    // Er hat die Zelle noch offen, wenn die Antwort kommt, und drückt erst danach Enter.
    await annaFirst("D1", ["7", "Enter"], ["8"]);
    await press(ben, "Enter");
    await expectCells({ D1: "7", D2: "2" });

    // Mehrere Zellen einfügen.
    await goTo(ben, "A1:A2");
    await press(ben, "ControlOrMeta+c");
    await annaFirst("E1", ["5", "Enter"], ["ControlOrMeta+v"], "E1");
    await expectCells({ E1: "5", E2: "2" });

    // Gleich danach gehört die Zelle wieder allen, auch Anna.
    for (const who of [ben, page]) {
      await goTo(who, "C1");
      await press(who, who === ben ? "3" : "4", "Enter");
      await expectCells({ C1: who === ben ? "3" : "4" });
    }
    await save(ben);
    for (const [cell, text] of Object.entries({ A1: "7", A2: "9", B1: "", C1: "4", D1: "7", E1: "5" }))
      expect(await storedNumber(ben, cell), cell).toBe(text);
  });
});

/** Sonst hielte Annas Engine Bens Sperre weiter für vergeben, und was sie dort tippt, fiele ohne ein Wort weg. */
test("whoever deleted a row can write where the other one was refused (#783)", async ({
  page,
  browser,
  baseURL,
}, testInfo) => {
  await withTwoPeople({ page, browser, baseURL }, { delay: 0, testInfo }, async (ben, lines) => {
    await goTo(page, "A1");
    await typeDown(page, ["1", "2", "3"], 20);
    await expect.poll(() => valueAt(ben, "A3")).toBe("3");
    for (const who of [page, ben]) await goTo(who, "A2");
    for (const who of [page, ben]) await saveEnded(who);
    lines.ben.hold();
    await page.getByRole("menuitem", { name: "Einfügen", exact: true }).click();
    await page.getByRole("menuitem", { name: "Zeile löschen", exact: true }).click();
    await expect.poll(() => valueAt(page, "A2")).toBe("3");
    await expect.poll(() => isSent(page)).toBe(true);
    await typeDown(ben, ["8"], 0);
    lines.ben.release();
    await expect.poll(() => valueAt(ben, "A2")).toBe("3");
    // Bis Bens Editor gesendet hat, wohin die Zeilen rückten, und damit seine Sperre zurückgibt.
    await ben.waitForTimeout(1_500);
    await goTo(page, "A2");
    await typeDown(page, ["5"], 0);
    for (const who of [page, ben]) await expect.poll(() => valueAt(who, "A2")).toBe("5");
  });
});
