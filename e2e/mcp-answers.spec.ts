import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, type TestInfo, type WebSocketRoute } from "@playwright/test";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import {
  collectErrors,
  credentialsFor,
  expectEditorReady,
  openFileId,
  openOwnFolder,
  pauseTyping,
  signIn,
  storedDocx,
  storedXml,
  typeOn,
  upload,
} from "./app";
import { paragraphTexts } from "./docx";
import { callTool, writeToken } from "./mcp";
import { test } from "./test";

/** Die Antwort eines Auftrags passt zum Dokument. */

/*
 * Was ein Werkzeug antwortet, steht so im Dokument (#333): Kommt eine Änderung nicht zustande, sagt
 * die Antwort es, und eine Datei bekommt nur dann eine neue Version, wenn sich etwas geändert hat.
 */

const HELLO = ["Hallo Schreibzeug", "Zweiter Absatz mit kursivem Text."];

const openForAgent = async (
  page: Page,
  testInfo: TestInfo,
  name: string,
  path = join(import.meta.dirname, "../test-files", name),
) => {
  const errors = collectErrors(page);
  await openOwnFolder(page, testInfo);
  await upload(page, path, name);
  await page.getByRole("link", { name, exact: true }).click();
  await expectEditorReady(page, errors);
  const id = openFileId(page);
  const token = await writeToken(page.request);
  return {
    id,
    call: async (tool: string, args: Record<string, unknown>) => {
      const { content, isError = false } = await callTool(page.request, token, tool, { id, ...args });
      return { text: content[0]?.text ?? "", isError };
    },
    paragraphs: async () => paragraphTexts(await storedXml(page, id)),
    versions: async () => {
      const reply = await page.request.get(`/api/files/${id}/versions`);
      return ((await reply.json()) as unknown[]).length;
    },
  };
};

const allow = (page: Page) => page.getByRole("button", { name: "Erlauben" }).click();

test("typing on does not answer the question for consent, and goes on in the field after it", async ({
  page,
}, testInfo) => {
  const { call } = await openForAgent(page, testInfo, "hello.docx");
  const name = page.getByLabel("Dateiname");
  await name.click();
  const answer = call("replace_text", { search: "Hallo", replace: "Moin" });
  const dialog = page.getByRole("dialog", { name: "Claude möchte dieses Dokument bearbeiten" });
  await expect(dialog).toBeFocused();
  await expect(dialog).toHaveAccessibleDescription(/möchte „hello\.docx“ ändern/);
  await typeOn(page);
  // Nach einem Blick aufs Blatt geht es weiter.
  await pauseTyping(page);
  await typeOn(page);
  await expect(dialog).toBeVisible();

  await dialog.getByRole("paragraph").click();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  expect((await answer).isError).toBe(true);
  await expect(name).toBeFocused();
  // Playwright tippt am Eingabeweg des Systems vorbei: Echte Tasten brauchen die Schreibmarke im Feld.
  expect(await name.evaluate((field) => Boolean(document.getSelection()?.anchorNode?.contains(field)))).toBe(
    true,
  );
});

test("jobs that wait for the same consent are all done", async ({ page }, testInfo) => {
  const { call, paragraphs } = await openForAgent(page, testInfo, "hello.docx");
  const texts = ["Eins", "Zwei", "Drei"];
  // Alle drei sind im Tab, bevor die Person antwortet.
  const answers = texts.map((markdown) => call("insert_content", { markdown, position: "end" }));
  await expect(page.getByRole("button", { name: "Erlauben" })).toBeVisible();
  await page.waitForTimeout(1_000);
  await allow(page);
  const places = (await Promise.all(answers)).map(({ text }) => text).sort();
  expect(places).toEqual([3, 4, 5].map((at) => `1 Absätze eingefügt, ab Element ${at}.`));
  const stored = await paragraphs();
  expect(stored.slice(0, 2)).toEqual(HELLO);
  expect(stored.slice(2).sort()).toEqual([...texts].sort());
});

/*
 * Der Server nimmt einen Auftrag nach zwei Minuten zurück (apps/server/src/agent/hub.ts). So lange
 * wartet der Test nicht: Er schickt dem Tab dieselbe Nachricht, oder trennt ihn.
 */
for (const end of ["withdrawn", "disconnected"] as const)
  test(`a job ${end} before the consent changes nothing any more`, async ({ page }, testInfo) => {
    const jobs: { id: string; tab: WebSocketRoute }[] = [];
    await page.routeWebSocket(/\/api\/agent\//, (tab) => {
      tab.connectToServer().onMessage((message) => {
        jobs.push({ id: (JSON.parse(String(message)) as { id: string }).id, tab });
        tab.send(message);
      });
    });
    const { call, paragraphs, versions } = await openForAgent(page, testInfo, "hello.docx");
    const answering = call("insert_content", { markdown: "Zu spät", position: "end" });
    const question = page.getByRole("dialog", { name: "Claude möchte dieses Dokument bearbeiten" });
    await expect(question).toBeVisible();
    if (end === "withdrawn") jobs[0]?.tab.send(JSON.stringify({ type: "withdraw", id: jobs[0].id }));
    else await jobs[0]?.tab.close();
    await expect(question).toBeHidden();
    const answer = await answering;
    expect(answer.isError, answer.text).toBe(true);
    expect(answer.text).toContain(end === "withdrawn" ? "nichts geändert" : "nicht mehr verbunden");
    expect(await versions()).toBe(1);

    // Getrennt verbindet sich der Tab von selbst neu.
    await expect.poll(async () => (await call("outline", {})).isError).toBe(false);
    const again = call("insert_content", { markdown: "Noch einmal", position: "end" });
    await allow(page);
    expect((await again).isError).toBe(false);
    expect(await paragraphs()).toEqual([...HELLO, "Noch einmal"]);
  });

test("after a break the open tab takes jobs again, without asking anew", async ({ page }, testInfo) => {
  const links: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/api\/agent\//, (tab) => {
    tab.connectToServer();
    links.push(tab);
  });
  const { call, paragraphs } = await openForAgent(page, testInfo, "hello.docx");
  const first = call("replace_text", { search: "Hallo", replace: "Guten Tag" });
  await allow(page);
  expect((await first).isError).toBe(false);
  await links.at(-1)?.close();
  await expect.poll(async () => (await call("outline", {})).isError).toBe(false);
  const again = await call("replace_text", { search: "Schreibzeug", replace: "Claude" });
  expect(again).toEqual({ text: "1-mal ersetzt.", isError: false });
  expect(await paragraphs()).toEqual(["Guten Tag Claude", HELLO[1]]);
});

/** Schickt Anfragen an den MCP-Server wie ein Client vor Protokoll 2026-07-28. */
const olderClient = async (page: Page) => {
  const headers = {
    accept: "application/json, text/event-stream",
    authorization: `Bearer ${await writeToken(page.request)}`,
    "mcp-protocol-version": "2025-11-25",
  };
  const send = (data: object) => page.request.post("/mcp", { headers, data: { jsonrpc: "2.0", ...data } });
  return {
    call: (id: number, name: string, args: object) =>
      send({ id, method: "tools/call", params: { name, arguments: args } }),
    // So sagt er ab, wenn seine Frist um ist.
    cancel: (requestId: number) =>
      send({ method: "notifications/cancelled", params: { requestId, reason: "timed out" } }),
  };
};

for (const after of ["", " after a break"])
  test(`a job the client no longer waits for${after} changes nothing, and is done once when repeated`, async ({
    page,
  }, testInfo) => {
    const links: WebSocketRoute[] = [];
    await page.routeWebSocket(/\/api\/agent\//, (tab) => {
      tab.connectToServer();
      links.push(tab);
    });
    const { id, call, paragraphs, versions } = await openForAgent(page, testInfo, "hello.docx");
    if (after) {
      await links[0]?.close();
      await expect.poll(() => links.length).toBe(2);
      await expect.poll(async () => (await call("outline", {})).isError).toBe(false);
    }
    const client = await olderClient(page);
    const waiting = client.call(7, "insert_content", { id, markdown: "Von Claude", position: "end" });
    const question = page.getByRole("dialog", { name: "Claude möchte dieses Dokument bearbeiten" });
    await expect(question).toBeVisible();
    await client.cancel(7);
    await expect(question).toBeHidden();
    expect(await (await waiting).text()).toContain("nichts geändert");
    expect(await versions()).toBe(1);

    const again = call("insert_content", { markdown: "Von Claude", position: "end" });
    await allow(page);
    expect((await again).isError).toBe(false);
    expect(await paragraphs()).toEqual([...HELLO, "Von Claude"]);
  });

test("a job cancelled while the tab connects again is not done once it is back", async ({
  page,
}, testInfo) => {
  const links: { tab: WebSocketRoute; server: WebSocketRoute }[] = [];
  const connecting = Promise.withResolvers<void>();
  const back = Promise.withResolvers<void>();
  await page.routeWebSocket(/\/api\/agent\//, async (tab) => {
    if (links.length > 0) {
      connecting.resolve();
      await back.promise;
    }
    links.push({ tab, server: tab.connectToServer() });
    // Der Server merkt vom Abriss zuerst nichts, wie bei einem Netz, das einfach weg ist.
    tab.onClose(() => {});
  });
  const { id, call, paragraphs, versions } = await openForAgent(page, testInfo, "hello.docx");
  const first = call("replace_text", { search: "Hallo", replace: "Guten Tag" });
  await allow(page);
  expect((await first).isError).toBe(false);
  const stored = await versions();

  // Die Person hat schon zugestimmt: Käme der Auftrag noch einmal an, liefe er gleich.
  const [old] = links;
  await old?.tab.close();
  await connecting.promise;
  const client = await olderClient(page);
  const waiting = client.call(7, "insert_content", { id, markdown: "Von Claude", position: "end" });
  await page.waitForTimeout(500);
  await client.cancel(7);
  back.resolve();
  await expect.poll(() => links.length).toBe(2);
  // Bis der Server die neue Verbindung kennt, geht die Gliederung an die alte, und niemand antwortet.
  const answers = async () => !(await call("outline", {})).isError;
  await expect.poll(() => Promise.race([answers(), page.waitForTimeout(500)])).toBe(true);
  await old?.server.close();
  expect(await (await waiting).text()).toContain("nicht mehr verbunden");
  expect(await versions()).toBe(stored);

  expect((await call("insert_content", { markdown: "Von Claude", position: "end" })).isError).toBe(false);
  expect(await paragraphs()).toEqual(["Guten Tag Schreibzeug", HELLO[1], "Von Claude"]);
});

test("a job cancelled while the one before it computes is not done", async ({ page }, testInfo) => {
  const { id, call, versions } = await openForAgent(page, testInfo, "hello.docx");
  const first = call("replace_text", { search: "Hallo", replace: "Guten Tag" });
  await allow(page);
  expect((await first).isError).toBe(false);
  const stored = await versions();
  // Die nächste Gliederung rechnet 5 s am Stück; so lange liest der Tab keine Nachricht.
  const frame = await (await page.getByTestId("engine-frame").elementHandle())?.contentFrame();
  await frame?.evaluate(() => {
    type Editor = { callCommand: (script: string, ...rest: unknown[]) => unknown };
    const { editor } = (window as unknown as { Asc: { editor: Editor } }).Asc;
    const callCommand = editor.callCommand.bind(editor);
    editor.callCommand = (script, ...rest) => {
      editor.callCommand = callCommand;
      const end = Date.now() + 5_000;
      while (Date.now() < end) {}
      return callCommand(script, ...rest);
    };
  });
  const outline = call("outline", {});
  await new Promise((resolve) => setTimeout(resolve, 500));
  const client = await olderClient(page);
  const waiting = client.call(7, "insert_content", { id, markdown: "Von Claude", position: "end" });
  await new Promise((resolve) => setTimeout(resolve, 1_000));
  await client.cancel(7);
  expect((await outline).isError).toBe(false);
  expect(await (await waiting).text()).toContain("nichts geändert");
  expect((await call("outline", {})).text).not.toContain("Von Claude");
  expect(await versions()).toBe(stored);
});

test("after a tab lost its connection during a job, the outline waits for it and shows the change", async ({
  page,
}, testInfo) => {
  const links: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/api\/agent\//, (tab) => {
    tab.connectToServer();
    links.push(tab);
  });
  const { call, paragraphs } = await openForAgent(page, testInfo, "hello.docx");
  // Das Speichern dauert, der Auftrag ist also noch nicht fertig, wenn die Verbindung abreißt.
  const saving = Promise.withResolvers<void>();
  await page.route(/\/api\/files\/[^/]+\/content/, async (route) => {
    if (route.request().method() === "GET") return route.continue();
    saving.resolve();
    await new Promise((resolve) => setTimeout(resolve, 5_000));
    await route.continue();
  });
  const inserting = call("insert_content", { markdown: "Von Claude", position: "end" });
  await allow(page);
  await saving.promise;
  await links.at(-1)?.close();
  expect((await inserting).text).toContain("Ruf so lange outline auf");
  await expect.poll(() => links.length).toBe(2);
  // Die erste Gliederung, die wieder ankommt, wartet, bis auch das Speichern fertig ist.
  await expect.poll(async () => (await call("outline", {})).isError, { timeout: 20_000 }).toBe(false);
  expect(await paragraphs()).toEqual([...HELLO, "Von Claude"]);
});

test("a question that closes does not decline the job that comes right after", async ({ page }, testInfo) => {
  const tabs: WebSocketRoute[] = [];
  const answers: string[] = [];
  await page.routeWebSocket(/\/api\/agent\//, (tab) => {
    tab.connectToServer();
    tab.onMessage((message) => void answers.push(String(message)));
    tabs.push(tab);
  });
  await openForAgent(page, testInfo, "hello.docx");
  const command = { type: "replaceText", search: "Hallo", replace: "Servus", matchCase: true };
  const send = (request: object) => tabs[0]?.send(JSON.stringify(request));
  const question = page.getByRole("dialog", { name: "Claude möchte dieses Dokument bearbeiten" });
  send({ type: "job", id: "0", command });
  await expect(question).toBeVisible();
  for (const round of Array.from({ length: 30 }, (_, index) => index + 1)) {
    send({ type: "withdraw", id: String(round - 1) });
    send({ type: "job", id: String(round), command });
    // Mal vor, mal nach dem Zeichnen: Der Browser meldet das Schließen erst danach.
    await page.waitForTimeout(round % 7);
  }
  await expect.poll(() => answers.length).toBe(30);
  expect(answers.filter((answer) => !answer.includes("nichts geändert"))).toEqual([]);
  await expect(question).toBeVisible();
});

test("cells outside the sheet are an error, and the next job goes on", async ({ page }, testInfo) => {
  const { call, versions } = await openForAgent(page, testInfo, "preise.xlsx");
  const set = (range: string, values: unknown[][] = [["Rabatt"]]) =>
    call("set_cells", { sheet: "Notizen", range, values });
  const first = set("ZZZ1");
  await allow(page);
  for (const answer of [await first, await set("A0"), await set("A9999999"), await set("XFD1", [[1, 2]])]) {
    expect(answer.isError, answer.text).toBe(true);
    expect(answer.text).toContain("XFD1048576");
  }
  expect(await versions()).toBe(1);
  expect(await set("A3")).toEqual({ text: "A3:A3 auf Blatt „Notizen“ gesetzt.", isError: false });
  expect(await versions()).toBe(2);
});

test("a formula the sheet does not take is an error, and nothing of the job is set", async ({
  page,
}, testInfo) => {
  const { call, versions } = await openForAgent(page, testInfo, "preise.xlsx");
  const set = (values: unknown[][]) => call("set_cells", { sheet: "Notizen", range: "B2", values });
  const broken = set([["neu", "=1+"]]);
  await allow(page);
  // Das Dokument rechnet deutsch: Mit Punkt ist 1.255 keine Zahl.
  for (const { answer, formula } of [
    { answer: await broken, formula: "=1+" },
    { answer: await set([["neu", "=ROUND(1.255,2)"]]), formula: "=ROUND(1.255,2)" },
  ]) {
    expect(answer.isError, answer.text).toBe(true);
    expect(answer.text).toContain(`„${formula}“ in C2`);
    expect(answer.text).toContain("nichts geändert");
  }
  expect((await call("outline", {})).text).toContain("Blatt „Notizen“: A1");
  expect(await versions()).toBe(1);
  expect(await set([["neu", "=ROUND(1,255;2)"]])).toEqual({
    text: "B2:C2 auf Blatt „Notizen“ gesetzt.",
    isError: false,
  });
});

/** preise.xlsx, in dessen Blatt „Notizen“ B2 bis D2 eine Zelle sind. */
const withMergedCells = (): Uint8Array => {
  const parts = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/preise.xlsx")));
  const path = "xl/worksheets/sheet2.xml";
  const xml = strFromU8(parts[path] as Uint8Array).replace(
    "</sheetData>",
    '</sheetData><mergeCells count="1"><mergeCell ref="B2:D2"/></mergeCells>',
  );
  return zipSync({ ...parts, [path]: strToU8(xml) });
};

/** Der Text einer Zelle in der gespeicherten Datei. */
const storedCell = async (page: Page, id: string, cell: string): Promise<string | undefined> => {
  const parts = unzipSync(await storedDocx(page, id));
  const xml = (path: string) => strFromU8(parts[path] as Uint8Array);
  const index = new RegExp(`<c r="${cell}"[^>]*><v>(\\d+)</v>`).exec(xml("xl/worksheets/sheet2.xml"))?.[1];
  const texts = [...xml("xl/sharedStrings.xml").matchAll(/<si>[\s\S]*?<\/si>/g)];
  return index && texts[Number(index)]?.[0].replace(/<[^>]*>/g, "").trim();
};

test("merged cells keep their value, and take no second one", async ({ page }, testInfo) => {
  const path = testInfo.outputPath("verbunden.xlsx");
  writeFileSync(path, withMergedCells());
  const { id, call, versions } = await openForAgent(page, testInfo, "verbunden.xlsx", path);
  const set = (values: unknown[][]) => call("set_cells", { sheet: "Notizen", range: "B2", values });
  const second = set([["links", "rechts"]]);
  await allow(page);
  const refused = await second;
  expect(refused.isError, refused.text).toBe(true);
  expect(refused.text).toMatch(/C2.*nichts geändert/);
  expect(await versions()).toBe(1);

  const title = await set([
    ["Titel", null, null],
    ["a", "b", "c"],
  ]);
  expect(title).toEqual({ text: "B2:D3 auf Blatt „Notizen“ gesetzt.", isError: false });
  expect(await storedCell(page, id, "B2")).toBe("Titel");
  expect(await storedCell(page, id, "D3")).toBe("c");
});

test("a replacement that changes nothing says so and stores no version", async ({ page }, testInfo) => {
  const { call, paragraphs, versions } = await openForAgent(page, testInfo, "hello.docx");
  const replace = (search: string, text: string) => call("replace_text", { search, replace: text });
  const missing = replace("Gibt es nicht", "x");
  await allow(page);
  expect(await missing).toEqual({
    text: "„Gibt es nicht“ kommt im Dokument nicht vor; nichts ersetzt.",
    isError: false,
  });
  // Als Sonderzeichen fände „^p“ das Ende eines Absatzes und „^#“ jede Ziffer; über zwei Absätze sucht die Engine nie.
  for (const text of ["^p", "^#", HELLO.join("\n")])
    expect((await replace(text, "x")).text).toContain("kommt im Dokument nicht vor; nichts ersetzt.");
  expect(await versions()).toBe(1);
  expect(await paragraphs()).toEqual(HELLO);
});

/** Womit die Suchleiste nach Sonderzeichen sucht (sdkjs word/Editor/Search/Pattern.js). */
const SIGNS = [..."ltp?#$nedfgm~s^w+=%vy"].map((sign) => `^${sign}`);

test("signs the search bar understands are plain text for an assistant", async ({ page }, testInfo) => {
  const { call, paragraphs } = await openForAgent(page, testInfo, "hello.docx");
  const replace = async (search: string, text: string) => {
    const answer = await call("replace_text", { search, replace: text });
    expect(answer, `${search} → ${text}`).toEqual({ text: "1-mal ersetzt.", isError: false });
  };
  const first = replace("Schreibzeug", SIGNS.join(" "));
  await allow(page);
  await first;
  expect((await paragraphs())[0]).toBe(`Hallo ${SIGNS.join(" ")}`);

  for (const [index, sign] of SIGNS.entries()) await replace(sign, `<${index}>`);
  expect((await paragraphs())[0]).toBe(`Hallo ${SIGNS.map((_, index) => `&lt;${index}&gt;`).join(" ")}`);
  await replace("Hallo", "x^");
  await replace("^", "²");
  expect((await paragraphs())[0]).toMatch(/^x² /);
});

/** hello.docx, dessen erster Absatz ein Tabulator und ein Zeilenumbruch teilen. */
const withTabAndBreak = (): Uint8Array => {
  const parts = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/hello.docx")));
  const line = "<w:p><w:r><w:t>Name:</w:t><w:tab/><w:t>Anna</w:t><w:br/><w:t>Ort</w:t></w:r></w:p>";
  const xml = strFromU8(parts["word/document.xml"] as Uint8Array).replace("<w:body>", `<w:body>${line}`);
  return zipSync({ ...parts, "word/document.xml": strToU8(xml) });
};

test("a tab and a line break are found as the outline shows them, and set as such", async ({
  page,
}, testInfo) => {
  const path = testInfo.outputPath("umbruch.docx");
  writeFileSync(path, withTabAndBreak());
  const { id, call } = await openForAgent(page, testInfo, "umbruch.docx", path);
  const shown = /Name:\sAnna\sOrt/.exec((await call("outline", {})).text)?.[0];
  expect(shown).toBeDefined();
  const replaced = call("replace_text", { search: shown, replace: "Ort:\tKiel\nLand" });
  await allow(page);
  expect(await replaced).toEqual({ text: "1-mal ersetzt.", isError: false });
  const first = /<w:p[ >][\s\S]*?<\/w:p>/.exec(await storedXml(page, id))?.[0] ?? "";
  expect(
    first.match(/<w:(?:t|tab|br)(?: [^>]*)?\/?>[^<]*/g)?.map((part) => part.replace(/ [^>/]*/, "")),
  ).toEqual(["<w:t>Ort:", "<w:tab/>", "<w:t>Kiel", "<w:br/>", "<w:t>Land"]);
});

/** hello.docx mit einem leeren Inhaltssteuerelement am Anfang, das diesen Platzhalter zeigt. */
const withPlaceholder = (text: string): Uint8Array => {
  const parts = unzipSync(readFileSync(join(import.meta.dirname, "../test-files/hello.docx")));
  const control = `<w:sdt><w:sdtPr><w:showingPlcHdr/><w:text/></w:sdtPr><w:sdtContent><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:sdtContent></w:sdt>`;
  const xml = strFromU8(parts["word/document.xml"] as Uint8Array).replace("<w:body>", `<w:body>${control}`);
  return zipSync({ ...parts, "word/document.xml": strToU8(xml) });
};

test("a match in the placeholder of a form field does not count as replaced", async ({ page }, testInfo) => {
  const path = testInfo.outputPath("formular.docx");
  writeFileSync(path, withPlaceholder("Name im Schreibzeug"));
  const { call, paragraphs, versions } = await openForAgent(page, testInfo, "formular.docx", path);
  const placeholder = call("replace_text", { search: "Name im", replace: "Anna" });
  await allow(page);
  const refused = await placeholder;
  expect(refused.isError, refused.text).toBe(true);
  expect(refused.text).toContain("nichts geändert");
  expect(await versions()).toBe(1);

  const some = await call("replace_text", { search: "Schreibzeug", replace: "Claude" });
  expect(some.isError, some.text).toBe(false);
  expect(some.text).toMatch(/^1 von 2 Treffern ersetzt\./);
  expect(await paragraphs()).toEqual(["Name im Schreibzeug", "Hallo Claude", HELLO[1]]);
});

/**
 * Kappt die Verbindung zum Relay und lässt keine neue zu. Was `loses` nennt, kommt schon vorher nicht an;
 * eine Antwort des Relays kommt erst nach `delays`.
 */
const cutter = async (
  page: Page,
  loses: (message: string | Buffer) => boolean = () => false,
  delays: (message: string | Buffer) => Promise<void> | undefined = () => undefined,
) => {
  const links: WebSocketRoute[] = [];
  const state = { isDown: false };
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    if (state.isDown) return void socket.close();
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      if (!loses(message)) server.send(message);
    });
    server.onMessage((message) => {
      const delay = delays(message);
      if (delay) void delay.then(() => socket.send(message));
      else socket.send(message);
    });
    links.push(socket);
  });
  return async () => {
    state.isDown = true;
    await links.at(-1)?.close();
    await expect(page.getByTestId("editor-status")).toHaveAttribute("data-connected", "false");
  };
};

test("a sheet the relay has dropped for good says that it changed nothing", async ({ page }, testInfo) => {
  const links: WebSocketRoute[] = [];
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    socket.connectToServer();
    links.push(socket);
  });
  const { call, versions } = await openForAgent(page, testInfo, "preise.xlsx");
  const allowed = call("set_cells", { range: "ZZZ1", values: [["x"]] });
  await allow(page);
  await allowed;
  // Wie das Relay eine Verbindung beendet (apps/server src/collab/limits.ts dropMessage).
  links.at(-1)?.send(JSON.stringify({ type: "drop", code: 4007, description: "Protokoll voll" }));
  await page.waitForTimeout(1_000);
  const answer = await call("set_cells", { sheet: "Notizen", range: "B7", values: [["Rabatt"]] });
  expect((await call("outline", {})).text).toMatch(/Blatt „Notizen“[^:]*: A1$/);
  expect(answer.isError, answer.text).toBe(true);
  expect(answer.text).toContain("nichts geändert");
  expect(await versions()).toBe(1);
});

type ToolCall = [tool: string, args: Record<string, unknown>];
const OFFLINE: { name: string; first: ToolCall; jobs: ToolCall[] }[] = [
  {
    name: "hello.docx",
    first: ["replace_text", { search: "Gibt es nicht", replace: "x" }],
    jobs: [
      ["replace_text", { search: "Schreibzeug", replace: "Claude" }],
      ["insert_content", { markdown: "Neu", position: "end" }],
    ],
  },
  {
    name: "preise.xlsx",
    first: ["set_cells", { range: "ZZZ1", values: [["x"]] }],
    jobs: [["set_cells", { sheet: "Notizen", range: "A3", values: [["Rabatt"]] }]],
  },
];

for (const { name, first, jobs } of OFFLINE)
  test(`without the connection to the others a job in ${name} says that it changed nothing`, async ({
    page,
  }, testInfo) => {
    const cut = await cutter(page);
    const { call, versions } = await openForAgent(page, testInfo, name);
    const allowed = call(...first);
    await allow(page);
    await allowed;
    await cut();
    for (const job of jobs) {
      const answer = await call(...job);
      expect(answer.isError, answer.text).toBe(true);
      expect(answer.text).toContain("nichts geändert");
      expect(answer.text).not.toContain("gespeichert");
    }
    expect(await versions()).toBe(1);
  });

test("alone, a change stands even when the relay does not answer for the lock", async ({
  page,
}, testInfo) => {
  await page.routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => {
      if (!isLock(message)) server.send(message);
    });
  });
  const { call, paragraphs } = await openForAgent(page, testInfo, "hello.docx");
  const answering = call("replace_text", { search: "Schreibzeug", replace: "Claude" });
  await allow(page);
  // Die Engine gibt nach 10 s auf (sdkjs common/docscoapi.js errorTimeOut).
  expect(await answering).toEqual({ text: "1-mal ersetzt.", isError: false });
  expect(await paragraphs()).toEqual(["Hallo Claude", HELLO[1]]);
});

/** Nachrichten des Relays kommen als Text. */
const isLock = (message: string | Buffer) => String(message).includes('"getLock"');

for (const { when, isShared, isSaving } of [
  { when: "with someone else there", isShared: true, isSaving: false },
  { when: "with someone else there, already sent", isShared: true, isSaving: true },
  { when: "alone, typing on", isShared: false, isSaving: false },
])
  test(`a change that stays when the connection breaks before the lock is answered counts, ${when}`, async ({
    page,
    browser,
  }, testInfo) => {
    const asked: unknown[] = [];
    // Das Relay lässt ein Speichern erst zu, wenn der Auftrag gelaufen ist: Dann geht dessen Änderung mit.
    const saves: (() => void)[] = [];
    let holdsSaves = false;
    const cut = await cutter(
      page,
      (message) => isLock(message) && asked.push(message) > 0,
      (message) =>
        holdsSaves && String(message).includes('"saveLock"')
          ? new Promise((resolve) => saves.push(resolve))
          : undefined,
    );
    const { call } = await openForAgent(page, testInfo, "hello.docx");
    const context = await browser.newContext();
    if (isShared) {
      const ben = await context.newPage();
      await signIn(ben, credentialsFor(testInfo));
      await ben.goto(page.url());
      await expectEditorReady(ben, collectErrors(ben));
      // Aufträge gehen an den Tab, der zuletzt dazukam: Anna lädt neu.
      await page.reload();
      await expectEditorReady(page, collectErrors(page));
      await page.bringToFront();
    }
    const typeOn = async () => {
      await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
      await page.keyboard.press("Control+End");
      await page.keyboard.type(" Weiter");
    };
    holdsSaves = isSaving;
    if (isSaving) {
      await typeOn();
      await expect.poll(() => saves.length).toBeGreaterThan(0);
    }
    const answering = call("replace_text", { search: "Schreibzeug", replace: "Claude" });
    await allow(page);
    if (isSaving) await page.waitForTimeout(1_000);
    holdsSaves = false;
    for (const goOn of saves) goOn();
    await expect.poll(() => asked.length).toBe(1);
    if (!isShared) await typeOn();
    await cut();
    // Nach 10 s gibt die Engine die Sperre auf.
    const { text } = await answering;
    expect((await call("outline", {})).text).toContain("Hallo Claude");
    expect(text).toMatch(/^1-mal ersetzt\./);
    await context.close();
  });

for (const knows of [true, false])
  test(`a paragraph someone else has locked stays, ${knows ? "known" : "not yet known"} to the tab`, async ({
    page,
    browser,
  }, testInfo) => {
    // Annas Tab erfährt von Bens Sperre nichts, bis sie selbst eine anfragt.
    let hidesLocks = false;
    await page.routeWebSocket(/\/api\/collab\//, (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        if (!(hidesLocks && isLock(message))) socket.send(message);
      });
    });
    const { call, paragraphs } = await openForAgent(page, testInfo, "hello.docx");

    // Bens Änderungen und Freigaben kommen beim Relay nicht an, seine Sperren schon.
    const context = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    let holdsBack = false;
    await context.routeWebSocket(/\/api\/collab\//, (socket) => {
      const server = socket.connectToServer();
      socket.onMessage((message) => {
        if (!holdsBack || isLock(message)) server.send(message);
      });
    });
    const ben = await context.newPage();
    await signIn(ben, credentialsFor(testInfo));
    await ben.goto(page.url());
    await expectEditorReady(ben, collectErrors(ben));
    // Aufträge gehen an den Tab, der zuletzt dazukam: Anna lädt neu.
    await page.reload();
    await expectEditorReady(page, collectErrors(page));

    hidesLocks = !knows;
    await ben.bringToFront();
    await ben.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
    await ben.keyboard.press("Control+Home");
    holdsBack = true;
    await ben.keyboard.press("Enter");
    await ben.waitForTimeout(1_000);
    hidesLocks = false;

    await page.bringToFront();
    const answering = call("replace_text", { search: "Schreibzeug", replace: "Claude" });
    await allow(page);
    const answer = await answering;
    expect(answer.isError, answer.text).toBe(true);
    expect(answer.text).toContain("nichts geändert");
    expect((await call("outline", {})).text).toContain("Hallo Schreibzeug");
    expect(await paragraphs()).toEqual(HELLO);
    await context.close();
  });

for (const when of ["while the change waits for its lock", "after the change"])
  test(`what the person types ${when} stays where their cursor is`, async ({ page, browser }, testInfo) => {
    // Annas Tab bekommt vom Relay keine Antwort auf seine Sperre, bis der Test sie freigibt.
    let holds = false;
    const held: (() => void)[] = [];
    await page.routeWebSocket(/\/api\/collab\//, (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        if (holds && isLock(message)) held.push(() => socket.send(message));
        else socket.send(message);
      });
    });
    const { call } = await openForAgent(page, testInfo, "hello.docx");
    const context = await browser.newContext();
    const ben = await context.newPage();
    await signIn(ben, credentialsFor(testInfo));
    await ben.goto(page.url());
    await expectEditorReady(ben, collectErrors(ben));
    // Aufträge gehen an den Tab, der zuletzt dazukam: Anna lädt neu.
    await page.reload();
    await expectEditorReady(page, collectErrors(page));
    await page.bringToFront();
    const allowing = call("replace_text", { search: "Fehlt", replace: "Claude" });
    await allow(page);
    await allowing;

    await page.getByTestId("engine-frame").click({ position: { x: 640, y: 210 } });
    await page.keyboard.press("Control+End");
    holds = when.startsWith("while");
    const replacing = call("replace_text", { search: "Schreibzeug", replace: "Claude" });
    if (holds) await expect.poll(() => held.length).toBeGreaterThan(0);
    else await replacing;
    await page.keyboard.type("xy");
    holds = false;
    for (const send of held) send();
    expect((await replacing).text).toBe("1-mal ersetzt.");
    await expect
      .poll(async () => (await call("outline", {})).text)
      .toBe("1. Hallo Claude\n2. Zweiter Absatz mit kursivem Text.xy");
    await context.close();
  });
