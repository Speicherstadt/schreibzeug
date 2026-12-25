import { join } from "node:path";
import { expect, type Page, type TestInfo, test, type WebSocketRoute } from "@playwright/test";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  openFileId,
  openOwnFolder,
  signIn,
  signUp,
  storedXml,
  upload,
} from "./app";
import { paragraphTexts } from "./docx";
import { callTool, writeToken } from "./mcp";

/*
 * Der Tab verbindet sich nach einer Unterbrechung neu, mit dem Cookie, das der Browser dann hat. Hat
 * sich inzwischen jemand anderes angemeldet, gilt das „Erlauben“ der ersten Person nicht für dessen
 * Assistenten.
 */

const HELLO = ["Hallo Schreibzeug", "Zweiter Absatz mit kursivem Text."];

/** Anna hat ihr Dokument offen und Claude darin erlaubt; Ben darf es auch bearbeiten. */
const annaAllowed = async (page: Page, testInfo: TestInfo) => {
  const tabs: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/api\/agent\//, (tab) => {
    tab.connectToServer();
    tabs.push(tab);
  });

  const ben = {
    ...credentialsFor(testInfo),
    name: "Ben Krämer",
    email: `ben-${testInfo.testId}-${testInfo.retry}@example.org`,
  };
  await signUp(page, ben);
  await page.context().clearCookies();

  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, join(import.meta.dirname, "../test-files/hello.docx"), "hello.docx");
  await page.getByRole("link", { name: "hello.docx", exact: true }).click();
  await expectEditorReady(page, errors);
  const id = openFileId(page);
  const shared = await page.request.put(`/api/nodes/${id}/shares`, {
    data: { email: ben.email, role: "edit" },
  });
  expect(shared.ok(), await shared.text()).toBe(true);

  const callAs = (token: string) => (tool: string, args: Record<string, unknown>) =>
    callTool(page.request, token, tool, { id, ...args });
  const claude = callAs(await writeToken(page.request));
  // Der Editor kann fertig sein, bevor der Tab beim Server angemeldet ist; dann fragt niemand nach.
  await expect.poll(async () => (await claude("outline", {})).isError ?? false).toBe(false);
  const first = claude("replace_text", { search: "Hallo", replace: "Moin" });
  await page.getByRole("button", { name: "Erlauben" }).click();
  expect((await first).isError ?? false).toBe(false);

  return {
    tabs,
    /** Ben meldet sich in diesem Browser an; zurück kommt sein Assistent. */
    benSignsIn: async () => {
      await signIn(page, ben);
      return callAs(await writeToken(page.request));
    },
    paragraphs: async () => paragraphTexts(await storedXml(page, id)),
  };
};

/** Wartet, bis der Tab es nach der Unterbrechung wieder versucht hat. */
const triedAgain = async (page: Page, tabs: WebSocketRoute[], before: number) => {
  await expect.poll(() => tabs.length, { timeout: 40_000 }).toBeGreaterThan(before);
  await page.waitForTimeout(1_000);
};

test("someone else's assistant does not edit with the consent the first person gave", async ({
  page,
}, testInfo) => {
  const { tabs, benSignsIn, paragraphs } = await annaAllowed(page, testInfo);
  // Annas Sitzung ist abgelaufen, der Browser hat ihr Cookie verworfen.
  await page.context().clearCookies();
  const ben = await benSignsIn();
  const before = tabs.length;
  await tabs.at(-1)?.close();
  await triedAgain(page, tabs, before);

  const answer = ben("replace_text", { search: "Schreibzeug", replace: "Ben" }).catch(() => null);
  await Promise.race([answer, page.waitForTimeout(10_000)]);
  expect(await paragraphs()).toEqual(["Moin Schreibzeug", HELLO[1]]);
});
