import { join } from "node:path";
import { type Browser, expect, type Page, type TestInfo } from "@playwright/test";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  openFileId,
  openOwnFolder,
  save,
  signUp,
  storedDocx,
  upload,
} from "./app";
import { partXml } from "./docx";
import { callTool, writeToken } from "./mcp";
import { test } from "./test";

/** Der Assistent setzt Zellen, während jemand anderes in der Tabelle schreibt (#369). */

const SHOWN = ["Artikel", "Barcode-Scanner", "Etikettendrucker", "Regaletiketten", "Gesamt"];

/** Was A1 bis A5 im Editor dieser Person enthalten (sdkjs cell/model/Workbook.js Range.getValue). */
const column = async (page: Page): Promise<string[]> => {
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  if (!frame) throw new Error("No engine frame.");
  return frame.evaluate(() => {
    type Sheet = { getRange2(range: string): { getValue(): string } };
    const { wbModel } = (window as unknown as { Asc: { editor: { wbModel: { getActiveWs(): Sheet } } } }).Asc
      .editor;
    return [1, 2, 3, 4, 5].map((row) => wbModel.getActiveWs().getRange2(`A${row}`).getValue());
  });
};

/** A1 in der neuesten Version auf dem Server. */
const storedFirstCell = async (page: Page, fileId: string) => {
  const xlsx = await storedDocx(page, fileId);
  const texts = [...partXml(xlsx, "xl/sharedStrings.xml").matchAll(/<si>.*?<\/si>/gs)];
  const index = /<c r="A1"[^>]*>.*?<v>(\d+)<\/v>/s.exec(partXml(xlsx, "xl/worksheets/sheet1.xml"))?.[1];
  return texts[Number(index)]?.[0].replace(/<[^>]*>/g, "");
};

const filledWith = (letter: string) => [1, 2, 3, 4, 5].map((row) => `${letter}${row}`);

/** Anna und Ben, jeder mit eigenem Konto, in derselben Tabelle; Annas Assistent bekommt die Aufträge. */
const openTogether = async (page: Page, browser: Browser, testInfo: TestInfo) => {
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/preise.xlsx"), "preise.xlsx");
  await page.getByRole("link", { name: "preise.xlsx", exact: true }).click();
  await expectEditorReady(page, collectErrors(page));
  const id = openFileId(page);

  const own = credentialsFor(testInfo);
  const email = own.email.replace("@", "-ben@");
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const ben = await context.newPage();
  await signUp(ben, { ...own, name: "Ben Krämer", email });
  const shared = await page.request.put(`/api/nodes/${id}/shares`, { data: { email, role: "edit" } });
  expect(shared.ok(), await shared.text()).toBe(true);
  await ben.goto(page.url());
  await expectEditorReady(ben, collectErrors(ben));

  /** Der Assistent dieser Person setzt A1 bis A5 auf dieses Zeichen und die Zeile, A1 auch auf anderes. */
  const assistantOf = async (someone: Page) => {
    const token = await writeToken(someone.request);
    return async (letter: string, first = `${letter}1`) => {
      const values = [first, ...filledWith(letter).slice(1)].map((value) => [value]);
      const reply = await callTool(someone.request, token, "set_cells", { id, range: "A1", values });
      return { text: reply.content[0]?.text ?? "", isError: reply.isError ?? false };
    };
  };
  return { ben, id, assistantOf };
};

const typeIntoFirstCell = async (page: Page, text: string) => {
  await page.bringToFront();
  await page.getByTestId("engine-frame").click({ position: { x: 100, y: 66 } });
  await page.keyboard.type(text);
};

const allow = (page: Page) => page.getByRole("button", { name: "Erlauben" }).click();

test("the assistant leaves a cell alone that someone is typing into", async ({ page, browser }, testInfo) => {
  const { ben, id, assistantOf } = await openTogether(page, browser, testInfo);
  const annas = await assistantOf(page);
  await typeIntoFirstCell(ben, "Ben schreibt");
  await ben.waitForTimeout(1_000);

  await page.bringToFront();
  const answering = annas("K");
  await allow(page);
  const answer = await answering;
  expect(answer.isError, answer.text).toBe(true);
  expect(answer.text).toContain(
    "ließ sich nicht sperren, meist weil dort gerade jemand schreibt; nichts geändert",
  );
  expect(await column(page)).toEqual(SHOWN);

  await ben.bringToFront();
  await ben.keyboard.press("Enter");
  for (const someone of [page, ben])
    await expect.poll(() => column(someone)).toEqual(["Ben schreibt", ...SHOWN.slice(1)]);

  // Ist die Zelle wieder frei, geht es, und beide und die Datei haben dasselbe.
  await expect.poll(() => annas("K")).toMatchObject({ isError: false });
  for (const someone of [page, ben]) await expect.poll(() => column(someone)).toEqual(filledWith("K"));
  expect(await storedFirstCell(page, id)).toBe("K1");
  await save(ben);
  expect(await storedFirstCell(page, id)).toBe("K1");
});

test("cells are free again after the sheet refused what the assistant wanted to set", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, assistantOf } = await openTogether(page, browser, testInfo);
  const annas = await assistantOf(page);
  const answering = annas("K", "=1+");
  await allow(page);
  const answer = await answering;
  expect(answer.isError, answer.text).toBe(true);
  expect(answer.text).toContain("„=1+“ in A1");
  expect(await column(page)).toEqual(SHOWN);

  await typeIntoFirstCell(ben, "Ben schreibt");
  await ben.keyboard.press("Enter");
  for (const someone of [page, ben])
    await expect.poll(() => column(someone)).toEqual(["Ben schreibt", ...SHOWN.slice(1)]);
});

test("nobody can type into the cells before the others have the assistant's values", async ({
  page,
  browser,
}, testInfo) => {
  // Annas Änderungen kommen erst nach drei Sekunden beim Relay an.
  let isSlow = false;
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      const isLate = isSlow && String(message).includes('"saveChanges"');
      setTimeout(() => server.send(message), isLate ? 3_000 : 0);
    });
  });
  const { ben, assistantOf } = await openTogether(page, browser, testInfo);
  const annas = await assistantOf(page);
  isSlow = true;
  const answering = annas("K");
  await allow(page);
  await expect.poll(() => column(page)).toEqual(filledWith("K"));
  await typeIntoFirstCell(ben, "Ben schreibt");
  await ben.keyboard.press("Enter");
  expect((await answering).isError).toBe(false);
  await ben.waitForTimeout(4_000);
  expect(await column(ben)).toEqual(await column(page));
});

test("of two assistants that set the same cells at once, one is told that it changed nothing", async ({
  page,
  browser,
}, testInfo) => {
  const { ben, assistantOf } = await openTogether(page, browser, testInfo);
  const [annas, bens] = [await assistantOf(page), await assistantOf(ben)];
  // Erst die Rückfragen beantworten, damit die Aufträge danach zugleich ankommen.
  for (const [someone, set] of [
    [page, annas],
    [ben, bens],
  ] as const) {
    await someone.bringToFront();
    const answering = set("V");
    await allow(someone);
    expect(await answering).toMatchObject({ isError: false });
    for (const each of [page, ben]) await expect.poll(() => column(each)).toEqual(filledWith("V"));
  }

  const answers = await Promise.all([annas("K"), bens("M")]);
  const shown = answers[0].isError ? "M" : "K";
  expect(answers.map(({ isError }) => isError).sort()).toEqual([false, true]);
  for (const each of [page, ben]) await expect.poll(() => column(each)).toEqual(filledWith(shown));

  // Die Sperre des anderen ist wieder frei: Beide können weiterschreiben.
  const other = answers[0].isError ? annas : bens;
  await expect.poll(() => other("N")).toMatchObject({ isError: false });
  for (const each of [page, ben]) await expect.poll(() => column(each)).toEqual(filledWith("N"));
  await typeIntoFirstCell(ben, "Ben schreibt");
  await ben.keyboard.press("Enter");
  for (const each of [page, ben])
    await expect.poll(() => column(each)).toEqual(["Ben schreibt", ...filledWith("N").slice(1)]);
});
