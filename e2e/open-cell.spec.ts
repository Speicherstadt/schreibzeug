import { readFile } from "node:fs/promises";
import { expect, type Page, type TestInfo, type WebSocketRoute } from "@playwright/test";
import {
  collectErrors,
  createFile,
  expectEditorReady,
  openAs,
  openFileId,
  openOwnFolder,
  storedDocx,
} from "./app";
import { partXml } from "./docx";
import { formulaBar, goTo, nameBox } from "./sheet";
import { test } from "./test";

/*
 * Eine Zelle, in der gerade jemand schreibt: Ihr Text steht noch nicht im Dokument, und solange sie offen
 * ist, sendet die Engine nichts (docs/internals/collaboration-saving.md). Speichern von Hand nimmt ihn mit (#537), das Autosave
 * lässt sie in Ruhe und speichert denselben Stand nur einmal (#501).
 */

const versionsOf = async (page: Page) =>
  ((await (await page.request.get(`/api/files/${openFileId(page)}/versions`)).json()) as unknown[]).length;
/** Die Texte der neuesten Version; ohne Text hat eine Tabelle den Teil nicht. */
const texts = async (page: Page, fileId = openFileId(page)) => {
  const bytes = await storedDocx(page, fileId);
  try {
    return partXml(bytes, "xl/sharedStrings.xml");
  } catch {
    return "";
  }
};
const status = (page: Page) => page.getByTestId("editor-status");

const openSheet = async (page: Page, testInfo: TestInfo) => {
  await openOwnFolder(page, testInfo);
  await createFile(page, "Tabelle", "Haushalt");
  await expectEditorReady(page, collectErrors(page));
};
/** „Miete“ steht gespeichert in A1, A2 ist die nächste Zelle. */
const withFirstCell = async (page: Page, testInfo: TestInfo) => {
  await openSheet(page, testInfo);
  await goTo(page, "A1");
  await page.keyboard.type("Miete");
  await page.keyboard.press("Enter");
  await expect(status(page)).toHaveText("Noch nicht gespeichert");
  await expect(status(page)).toHaveText("Gespeichert");
};

/** Speichert mit Strg+S und wartet auf die Antwort des Servers. */
const saveByKey = async (page: Page) => {
  const stored = page.waitForResponse((response) => response.request().method() === "PUT");
  await page.keyboard.press("Control+s");
  await stored;
};
const enter = async (page: Page, cell: string, text: string) => {
  await goTo(page, cell);
  await page.keyboard.type(text);
  await page.keyboard.press("Enter");
};
/** Wartet das Autosave ab: `saveByKey` nähme sonst dessen Antwort für die eigene. */
const settled = (page: Page) => expect(status(page)).toHaveText("Gespeichert");
/** Eine Zelle, wie sie in der neuesten Version steht. */
const cellInFile = async (page: Page, cell: string) => {
  const sheet = partXml(await storedDocx(page, openFileId(page)), "xl/worksheets/sheet1.xml");
  return new RegExp(`<c r="${cell}".*?</c>`).exec(sheet)?.[0] ?? "";
};

type Engine = {
  Asc: {
    editor: {
      asc_addAutoFilter(style: string, options: unknown): void;
      asc_getAddFormatTableOptions(range: string): unknown;
      wbModel: {
        getActiveWs(): {
          getRange2(range: string): { getValueWithFormat(): string };
          TableParts: { Ref: { getName(): string } }[] | null;
        };
      };
    };
  };
};
const engineFrame = async (page: Page) => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame;
};
/** Was das Blatt in einer Zelle zeigt. */
const shown = async (page: Page, cell: string) =>
  (await engineFrame(page)).evaluate((at) => {
    const { wbModel } = (window as unknown as Engine).Asc.editor;
    return wbModel.getActiveWs().getRange2(at).getValueWithFormat();
  }, cell);
/** Die Bereiche der formatierten Tabellen. */
const tables = async (page: Page) =>
  (await engineFrame(page)).evaluate(() => {
    const { wbModel } = (window as unknown as Engine).Asc.editor;
    return (wbModel.getActiveWs().TableParts ?? []).map(({ Ref }) => Ref.getName().replaceAll("$", ""));
  });
/** „Name“ und „Anna“ in A1 und A2, als Tabelle formatiert. */
const withTable = async (page: Page, testInfo: TestInfo) => {
  await openSheet(page, testInfo);
  await enter(page, "A1", "Name");
  await enter(page, "A2", "Anna");
  await (await engineFrame(page)).evaluate(() => {
    const { editor } = (window as unknown as Engine).Asc;
    editor.asc_addAutoFilter("TableStyleMedium2", editor.asc_getAddFormatTableOptions("A1:A2"));
  });
  await expect.poll(() => tables(page)).toEqual(["A1:A2"]);
  await settled(page);
};
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });

const WAYS = [
  ["Strg+S", (page: Page) => page.keyboard.press("Control+s")],
  [
    "der Knopf „Speichern“",
    (page: Page) => page.getByRole("button", { name: "Speichern", exact: true }).click(),
  ],
] as const;
const PLACES = [
  ["in der Zelle", (page: Page) => page.keyboard.type("Strom")],
  [
    "in der Formelleiste",
    async (page: Page) => {
      await formulaBar(page).click();
      await page.keyboard.type("Strom");
    },
  ],
] as const;

for (const [way, save] of WAYS)
  for (const [place, type] of PLACES)
    test(`${way} speichert, was ${place} getippt ist, und man schreibt weiter`, async ({
      page,
    }, testInfo) => {
      await withFirstCell(page, testInfo);
      await type(page);
      await expect(status(page)).toHaveText("Noch nicht gespeichert");
      await save(page);
      await expect.poll(() => texts(page)).toContain("Strom");
      await expect(status(page)).toHaveText("Gespeichert");
      await page.keyboard.type(" und Gas");
      await expect(formulaBar(page)).toHaveValue("Strom und Gas");
      await page.keyboard.press("Enter");
      await expect.poll(() => texts(page)).toContain("Strom und Gas");
      expect(await texts(page)).toContain("Miete");
    });

test("Nach Strg+S steht die Schreibmarke, wo sie war, auch mitten im Text", async ({ page }, testInfo) => {
  await withFirstCell(page, testInfo);
  await formulaBar(page).click();
  await page.keyboard.type("Strkosten");
  await page.keyboard.press("Home");
  for (let n = 0; n < 3; n++) await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Control+s");
  await expect.poll(() => texts(page)).toContain("Strkosten");
  await page.keyboard.type("om");
  await page.keyboard.press("Enter");
  await expect.poll(() => texts(page)).toContain("Stromkosten");
});

test("Was die Engine beim Verlassen umformt, steht nach Strg+S weiter da, wie es getippt ist", async ({
  page,
}, testInfo) => {
  await withFirstCell(page, testInfo);
  await page.keyboard.type("=SUM(1;2"); // die Klammer ergänzt sie
  await page.keyboard.press("Control+s");
  await expect(status(page)).toHaveText("Gespeichert");
  await expect(formulaBar(page)).toHaveValue("=SUM(1;2");
  await page.keyboard.type(";4)");
  await page.keyboard.press("Enter");
  await goTo(page, "A2");
  await expect(formulaBar(page)).toHaveValue("=SUM(1;2;4)");
});

test("Eine Zahl bleibt eine Zahl, auch wenn ihr Anfang beim Speichern ein Datum war", async ({
  page,
}, testInfo) => {
  await withFirstCell(page, testInfo);
  await page.keyboard.type("10.1");
  await page.keyboard.press("Control+s");
  await expect(status(page)).toHaveText("Gespeichert");
  await page.keyboard.type("23");
  await page.keyboard.press("Enter");
  await goTo(page, "A2");
  await expect(formulaBar(page)).toHaveValue("10123");
  // Ein Schritt zurück nimmt die ganze Eingabe zurück, das Speichern dazwischen zählt nicht.
  await page.keyboard.press("Control+z");
  await expect(formulaBar(page)).toHaveValue("");
});

/** „Strom“ steht in der offenen Zelle A2, die Verbindung bleibt weg; dann Strg+S. Gibt den Status der Antwort zurück. */
const saveWhileAway = async (
  page: Page,
  testInfo: TestInfo,
  beforeSave: () => Promise<unknown> = async () => {},
) => {
  const links: WebSocketRoute[] = [];
  const network = { up: true };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    if (!network.up) return void socket.close();
    socket.connectToServer();
    links.push(socket);
  });
  await withFirstCell(page, testInfo);
  await page.keyboard.type("Strom");
  network.up = false;
  await links.at(-1)?.close();
  await expect(status(page)).toHaveAttribute("data-connected", "false");
  await beforeSave();
  const answered = page.waitForResponse((response) => response.request().method() === "PUT");
  await page.keyboard.press("Control+s");
  return (await answered).status();
};

test("Während einer Unterbrechung speichert Strg+S den Text der offenen Zelle (#595)", async ({
  page,
}, testInfo) => {
  expect(await saveWhileAway(page, testInfo)).toBe(200);
  await expect(formulaBar(page)).toHaveValue("Strom");
  expect(await texts(page)).toMatch(/Miete.*Strom/s);
  await expect(status(page)).toHaveAttribute("data-modified", "false");
});

test("Lehnt der Server das während einer Unterbrechung ab, verwirft Strg+S den Text der offenen Zelle nicht", async ({
  page,
}, testInfo) => {
  const refuse = () =>
    page.route(/\/content$/, (route) =>
      route.request().method() === "PUT"
        ? route.fulfill({ status: 409, json: { error: { kind: "conflict", code: "session_gone" } } })
        : route.fallback(),
    );
  expect(await saveWhileAway(page, testInfo, refuse)).toBe(409);
  await expect(formulaBar(page)).toHaveValue("Strom");
  await expect(status(page)).toHaveAttribute("data-modified", "true");
});

for (const [key, next] of [
  ["ArrowRight", "B2"],
  ["ArrowDown", "A3"],
] as const)
  test(`Nach Strg+S verlässt ${key} die Zelle wie zuvor`, async ({ page }, testInfo) => {
    await withFirstCell(page, testInfo);
    await page.keyboard.type("120");
    await saveByKey(page);
    await page.keyboard.press(key);
    await expect(nameBox(page)).toHaveValue(next);
    await page.keyboard.type("45");
    await page.keyboard.press("Enter");
    await goTo(page, next);
    await expect(formulaBar(page)).toHaveValue("45");
    await goTo(page, "A2");
    await expect(formulaBar(page)).toHaveValue("120");
  });

test("Strg+Z in der Zelle nimmt auch nach Strg+S den letzten Buchstaben zurück", async ({
  page,
}, testInfo) => {
  await withFirstCell(page, testInfo);
  await page.keyboard.type("=SUM(1;2");
  await saveByKey(page);
  await page.keyboard.press("Control+z");
  await expect(formulaBar(page)).toHaveValue("=SUM(1;");
  await expect(status(page)).toHaveText("Noch nicht gespeichert");
});

test("Fett nach dem Speichern gilt als nicht gespeichert", async ({ page }, testInfo) => {
  await withFirstCell(page, testInfo);
  await page.keyboard.type("Strom");
  await saveByKey(page);
  await expect(status(page)).toHaveText("Gespeichert");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+b");
  await expect(status(page)).toHaveText("Noch nicht gespeichert");
});

test("Wer für eine Formel ein anderes Blatt zeigt, bleibt bei Strg+S dort", async ({ page }, testInfo) => {
  await withFirstCell(page, testInfo);
  await page.getByRole("button", { name: "Blatt hinzufügen" }).click();
  await expect(tab(page, "Tabelle2")).toHaveAttribute("aria-selected", "true");
  await goTo(page, "A1");
  await page.keyboard.type("=1+");
  await tab(page, "Tabelle1").click();
  await page.getByTestId("engine-frame").click({ position: { x: 100, y: 60 } });
  await expect(formulaBar(page)).toHaveValue(/^=1\+Tabelle1!/);
  const formula = await formulaBar(page).inputValue();
  await saveByKey(page);
  await expect(tab(page, "Tabelle1")).toHaveAttribute("aria-selected", "true");
  await expect(formulaBar(page)).toHaveValue(formula);
});

test("Strg+S rechnet abhängige Formeln für die Datei mit, im Blatt bleiben sie bis zum Verlassen", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await enter(page, "A1", "5");
  await enter(page, "B1", "=A1*2");
  await settled(page);
  await goTo(page, "A1");
  await page.keyboard.type("120");
  await saveByKey(page);
  expect(await cellInFile(page, "A1")).toContain("<v>120</v>");
  expect(await cellInFile(page, "B1")).toContain("<v>240</v>");
  expect(await shown(page, "B1")).toBe("10");
  await page.keyboard.press("Escape");
  await expect.poll(() => cellInFile(page, "B1")).toContain("<v>10</v>");
});

for (const [what, typed, content] of [
  ["eine Formel mit Plus davor", "+A1*2", "<v>10</v>"],
  ["eine negative Zahl", "-3,5", "<v>-3.5</v>"],
  ["eine Telefonnummer", "+49 30 1234", 't="s"'],
] as const)
  test(`Strg+S schreibt ${what} in die Datei, wie es nach dem Verlassen dasteht`, async ({
    page,
  }, testInfo) => {
    await openSheet(page, testInfo);
    await enter(page, "A1", "5");
    await settled(page);
    await goTo(page, "B1");
    await page.keyboard.type(typed);
    await saveByKey(page);
    const open = await cellInFile(page, "B1");
    expect(open).toContain(content);
    await page.keyboard.press("Enter");
    await saveByKey(page);
    const left = await cellInFile(page, "B1");
    const plain = (cell: string) =>
      cell.replace(/ s="\d+"/, "").replace(/<v>\d+<\/v>(?=<\/c>)/, what === "eine Telefonnummer" ? "" : "$&");
    expect(plain(open)).toBe(plain(left));
  });

for (const [what, typed] of [
  ["auf eine Zelle schrumpft", "1"],
  ["keinen Platz mehr hat", "9"],
] as const)
  test(`Eine Formel mit mehreren Ergebnissen steht nach Strg+S und Escape wieder da, auch wenn sie beim Speichern ${what}`, async ({
    page,
  }, testInfo) => {
    await openSheet(page, testInfo);
    await enter(page, "A1", "3");
    await enter(page, "B6", "wichtig");
    await enter(page, "B1", "=SEQUENCE(A1)");
    await expect.poll(() => shown(page, "B3")).toBe("3");
    await settled(page);
    await goTo(page, "A1");
    await page.keyboard.type(typed);
    await saveByKey(page);
    await page.keyboard.press("Escape");
    expect([await shown(page, "B1"), await shown(page, "B2"), await shown(page, "B3")]).toEqual([
      "1",
      "2",
      "3",
    ]);
  });

test("Eine Formel ohne Platz für ihre Ergebnisse hindert Strg+S nicht, den Text anderer Zellen mitzunehmen", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await enter(page, "A1", "9");
  await enter(page, "B6", "wichtig");
  await enter(page, "B1", "=SEQUENCE(A1)");
  await expect.poll(() => shown(page, "B1")).toBe("#SPILL!");
  await settled(page);
  await goTo(page, "D4");
  await page.keyboard.type("Strom");
  await saveByKey(page);
  expect(await texts(page)).toContain("Strom");
  await expect(status(page)).toHaveText("Gespeichert");
  await page.keyboard.press("Escape");
  expect(await shown(page, "B1")).toBe("#SPILL!");
});

test("Eine Formel mit mehreren Ergebnissen gilt bis zum Verlassen der Zelle als nicht gespeichert", async ({
  page,
}, testInfo) => {
  await withFirstCell(page, testInfo);
  await page.keyboard.type("=SEQUENCE(2;3)");
  await saveByKey(page);
  // Die Datei hätte nur das erste der sechs Ergebnisse.
  expect(await cellInFile(page, "A2")).not.toContain("SEQUENCE");
  await expect(status(page)).toHaveText("Noch nicht gespeichert");
  await page.keyboard.press("Enter");
  await expect.poll(() => cellInFile(page, "A2")).toContain('ref="A2:C3"');
});

test("Nach Strg+S mit einer Formel, die die Spalte breiter macht, geht nichts verloren", async ({
  page,
}, testInfo) => {
  await withFirstCell(page, testInfo);
  await page.keyboard.type("=123456*1000000");
  await saveByKey(page);
  await expect(status(page)).toHaveText("Gespeichert");
  await page.keyboard.press("Escape");
  expect(await shown(page, "A2")).toBe("");
  await enter(page, "C5", "Gas");
  await expect.poll(() => texts(page)).toContain("Gas");
  await page.keyboard.press("Control+z");
  await expect.poll(() => shown(page, "C5")).toBe("");
});

test("Verworfener Text steht nicht still in der Datei, auch wenn gleich die nächste Zelle offen ist", async ({
  page,
}, testInfo) => {
  await withFirstCell(page, testInfo);
  await page.keyboard.type("Strom");
  await saveByKey(page);
  await page.keyboard.press("Escape");
  await page.keyboard.press("F2");
  await expect.poll(() => texts(page)).not.toContain("Strom");
  await expect(status(page)).toHaveText("Gespeichert");
});

test("Unter einer formatierten Tabelle ändert Strg+S die Tabelle nicht, auch nicht bei der anderen Person", async ({
  page,
  browser,
}, testInfo) => {
  await withTable(page, testInfo);
  const { page: ben } = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await goTo(page, "A3");
  await page.keyboard.type("Ben");
  await saveByKey(page);
  expect(await texts(page)).toContain("Ben");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(3_000); // so lange dürfte eine Sperre höchstens brauchen
  expect([await tables(page), await tables(ben)]).toEqual([["A1:A2"], ["A1:A2"]]);
});

test("Im Kopf einer formatierten Tabelle gilt der Text bis zum Verlassen als nicht gespeichert", async ({
  page,
}, testInfo) => {
  await withTable(page, testInfo);
  await goTo(page, "A1");
  await page.keyboard.type("Vorname");
  await saveByKey(page);
  expect(await texts(page)).not.toContain("Vorname");
  await expect(status(page)).toHaveText("Noch nicht gespeichert");
  await page.keyboard.press("Enter");
  await expect.poll(() => texts(page)).toContain("Vorname");
});

test("Der Download als CSV nimmt die offene Zelle mit", async ({ page }, testInfo) => {
  await withFirstCell(page, testInfo);
  await page.keyboard.type("Strom");
  await page.getByRole("menubar").getByRole("menuitem", { name: "Datei", exact: true }).click();
  const download = page.waitForEvent("download");
  await page.getByRole("menuitem", { name: /CSV/ }).click();
  expect(await readFile(await (await download).path(), "utf8")).toContain("Strom");
});

test("Eine angefangene Formel bleibt bei Strg+S offen und gilt als nicht gespeichert", async ({
  page,
}, testInfo) => {
  const errors = collectErrors(page);
  await withFirstCell(page, testInfo);
  await page.keyboard.type("=1+");
  const stored = page.waitForResponse((response) => response.request().method() === "PUT");
  await page.keyboard.press("Control+s");
  await stored;
  await expect(status(page)).toHaveText("Noch nicht gespeichert");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");
  await goTo(page, "A2");
  await expect(formulaBar(page)).toHaveValue("=1+2");
  expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
});

/** Ob der Browser beim Schließen des Tabs fragt. */
const warnsOnClose = async (page: Page) => {
  const warned = page.waitForEvent("dialog", { timeout: 5_000 }).then(
    async (dialog) => {
      await dialog.accept();
      return true;
    },
    () => false,
  );
  await page.close({ runBeforeUnload: true });
  return warned;
};

test("Ein Blatt lässt sich auch umbenennen, solange eine falsche Formel ihre Zelle offen hält", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await goTo(page, "A1");
  await page.keyboard.type("=1+*");
  await page.getByRole("tab").first().dblclick();
  await page.getByRole("textbox", { name: "Name des Blatts" }).fill("Ausgaben");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("tab")).toHaveText(["Ausgaben"]);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(formulaBar(page)).toHaveValue("=1+*");
});

for (const command of ["Blatt hinzufügen", "Löschen"])
  test(`Nach „${command}“ neben einer falschen Formel läuft der Editor weiter`, async ({
    page,
  }, testInfo) => {
    const errors = collectErrors(page);
    await openSheet(page, testInfo);
    await page.getByRole("button", { name: "Blatt hinzufügen" }).click();
    await expect(page.getByRole("tab")).toHaveCount(2);
    await goTo(page, "F20");
    await page.keyboard.type("=1+*");
    if (command === "Löschen") await page.getByRole("button", { name: "Blatt bearbeiten" }).click();
    await page
      .getByRole("button", { name: command })
      .or(page.getByRole("menuitem", { name: command }))
      .click();
    const refused = page
      .getByRole("status")
      .filter({ hasText: /Kein Blatt hinzugefügt|Blatt nicht gelöscht/ });
    await expect(refused).toBeVisible();
    await expect(page.getByRole("tab")).toHaveCount(2);
    await page.keyboard.press("Escape");
    await enter(page, "B30", "da");
    await goTo(page, "B30");
    await expect(formulaBar(page)).toHaveValue("da");
    await expect(status(page)).not.toHaveText("Fehler im Editor");
    expect(errors.filter((line) => line.includes("[engine]"))).toEqual([]);
  });

test("Der Tab schließt nicht ohne Warnung, solange Text in einer offenen Zelle fehlt", async ({
  page,
}, testInfo) => {
  await withFirstCell(page, testInfo);
  await page.keyboard.type("Strom");
  await page.waitForTimeout(6_000); // länger als das Autosave (3 s)
  expect(await texts(page)).not.toContain("Strom");
  await expect(status(page)).toHaveText("Noch nicht gespeichert");
  expect(await warnsOnClose(page)).toBe(true);
});

test("Eine Zelle, die nur geöffnet wurde, löst keine Warnung aus", async ({ page }, testInfo) => {
  await withFirstCell(page, testInfo);
  await goTo(page, "A1");
  await page.keyboard.press("F2");
  await page.waitForTimeout(4_000);
  await expect(status(page)).toHaveText("Gespeichert");
  expect(await versionsOf(page)).toBe(2);
  expect(await warnsOnClose(page)).toBe(false);
});

test("Nach Strg+S mit Escape verworfen, steht der Text auch in der Datei nicht mehr", async ({
  page,
}, testInfo) => {
  await withFirstCell(page, testInfo);
  await page.keyboard.type("Strom");
  await saveByKey(page);
  expect(await texts(page)).toContain("Strom");
  await page.keyboard.press("Escape");
  await expect(formulaBar(page)).toHaveValue("");
  await expect.poll(() => texts(page)).not.toContain("Strom");
  await expect(status(page)).toHaveText("Gespeichert");
});

test("Ging nur die Antwort auf Strg+S verloren, steht verworfener Text danach auch nicht mehr in der Datei", async ({
  page,
}, testInfo) => {
  await withFirstCell(page, testInfo);
  await page.keyboard.type("Strom");
  const lost = { count: 0 };
  await page.route(/\/content$/, async (route) => {
    if (route.request().method() !== "PUT" || lost.count > 0) return route.fallback();
    lost.count++;
    await route.fetch();
    await route.abort("connectionreset");
  });
  const failed = page.waitForEvent("requestfailed", (request) => request.method() === "PUT");
  await page.keyboard.press("Control+s");
  await failed;
  expect(await texts(page)).toContain("Strom");
  await page.keyboard.press("Escape");
  await expect.poll(() => texts(page), { timeout: 25_000 }).not.toContain("Strom");
  await expect(status(page)).toHaveText("Gespeichert");
});

test("Mit Escape verworfen, gilt die Tabelle wieder als gespeichert", async ({ page }, testInfo) => {
  await withFirstCell(page, testInfo);
  await page.keyboard.type("Strom");
  await expect(status(page)).toHaveText("Noch nicht gespeichert");
  await page.keyboard.press("Escape");
  await expect(status(page)).toHaveText("Gespeichert");
  await page.waitForTimeout(4_000);
  expect(await versionsOf(page)).toBe(2);
});

test("Wer eine Zelle offen lässt, bekommt nicht alle paar Sekunden eine Version", async ({
  page,
}, testInfo) => {
  await openSheet(page, testInfo);
  await goTo(page, "A1");
  await page.keyboard.type("Miete");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Strom");
  await expect.poll(() => versionsOf(page)).toBe(2);
  expect(await texts(page)).toContain("Miete");
  await page.waitForTimeout(12_000); // vier Runden des Autosaves (AUTOSAVE_DELAY.author: 3 s)
  expect(await versionsOf(page)).toBe(2);
  await page.keyboard.press("Enter");
  await expect.poll(() => texts(page)).toContain("Strom");
});

test("Zu zweit speichert Strg+S die offene Zelle, und die andere Person sieht sie nach dem Verlassen", async ({
  page,
  browser,
}, testInfo) => {
  await withFirstCell(page, testInfo);
  const { page: ben } = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await goTo(page, "A2");
  await page.keyboard.type("Strom");
  await page.keyboard.press("Control+s");
  await expect.poll(() => texts(page)).toContain("Strom");
  await page.keyboard.type(" und Gas");
  await page.keyboard.press("Enter");
  await expect.poll(() => texts(page)).toContain("Strom und Gas");
  await ben.bringToFront();
  await goTo(ben, "A2");
  await expect(formulaBar(ben)).toHaveValue("Strom und Gas");
});

test("Zu zweit speichern mit offener Zelle nicht beide abwechselnd, und nichts fehlt", async ({
  page,
  browser,
}, testInfo) => {
  await openSheet(page, testInfo);
  const fileId = openFileId(page);
  const { page: ben } = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await goTo(page, "A1");
  await page.keyboard.type("Miete");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Strom");
  await ben.bringToFront();
  await goTo(ben, "C1");
  await ben.keyboard.type("Ben");
  await ben.keyboard.press("Enter");
  await expect.poll(() => texts(ben, fileId), { timeout: 30_000 }).toContain("Ben");
  await ben.waitForTimeout(20_000); // bis jede Person ihr Eigenes gespeichert hat
  const versions = await versionsOf(ben);
  await ben.waitForTimeout(17_000); // länger als AUTOSAVE_DELAY.fallback (15 s)
  expect(await versionsOf(ben)).toBe(versions);
  await page.bringToFront();
  await page.keyboard.press("Enter");
  const missing = async () => {
    const stored = await texts(page, fileId);
    return ["Miete", "Strom", "Ben"].filter((text) => !stored.includes(text));
  };
  await expect.poll(missing, { timeout: 30_000 }).toEqual([]);
});

test("Fehlt der Kopie eine Änderung der anderen, wartet das Autosave auf das Ende der offenen Zelle", async ({
  page,
  browser,
}, testInfo) => {
  await withFirstCell(page, testInfo);
  const { page: ben } = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  await goTo(page, "A2");
  await page.keyboard.type("Strom");
  // Bens Änderung kommt an, seine Version nicht; dann geht er.
  await ben.route(/\/content$/, (route) =>
    route.request().method() === "PUT" ? route.abort() : route.continue(),
  );
  await ben.bringToFront();
  await goTo(ben, "C1");
  await ben.keyboard.type("Ben");
  await ben.keyboard.press("Enter");
  await ben.waitForTimeout(2_500);
  await ben.context().close();
  await page.bringToFront();
  const versions = await versionsOf(page);
  await page.waitForTimeout(20_000); // länger als AUTOSAVE_DELAY.fallback (15 s)
  expect(await versionsOf(page)).toBe(versions);
  await page.keyboard.press("Enter");
  await expect.poll(() => texts(page), { timeout: 40_000 }).toContain("Ben");
  expect(await texts(page)).toContain("Strom");
});

test.describe("am Handy", () => {
  test.use({ viewport: { width: 390, height: 800 }, isMobile: true, hasTouch: true });

  test("Der Knopf „Speichern“ nimmt mit, was in der Formelleiste getippt ist, und man schreibt weiter", async ({
    page,
  }, testInfo) => {
    await openSheet(page, testInfo);
    await formulaBar(page).tap();
    await page.keyboard.type("Strom");
    await expect(status(page)).toHaveAttribute("data-modified", "true");
    await page.getByRole("button", { name: "Speichern", exact: true }).tap();
    await expect.poll(() => texts(page)).toContain("Strom");
    // Mit dem Tipp auf den Knopf verlässt der Fokus die Leiste, und die Bildschirmtastatur geht zu.
    await formulaBar(page).tap();
    await page.keyboard.press("End");
    await page.keyboard.type(" und Gas");
    await expect(formulaBar(page)).toHaveValue("Strom und Gas");
    await page.keyboard.press("Enter");
    await expect.poll(() => texts(page)).toContain("Strom und Gas");
  });
});
