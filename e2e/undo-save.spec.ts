import { expect, type Page, type WebSocketRoute } from "@playwright/test";
import { collectErrors, expectEditorReady, openAs, openFileId, openOwnFolder } from "./app";
import { test } from "./test";
import {
  button,
  copiesOf,
  engineErrors,
  expectStored,
  joinRightAfterUndo,
  openUpToAuth,
  pdf,
  sheet,
  slides,
  typed,
  typedAndStored,
  versionOf,
  word,
} from "./undo-editors";

/*
 * Rückgängig nach dem Speichern (#303): Die Engine streicht dabei Änderungen, die sie schon gesendet
 * hat, aus dem Protokoll des Relays (`deleteIndex`, docs/internals/collaboration-saving.md). Danach entsteht genau
 * eine neue Version, mit dem Stand nach dem Rückgängig.
 */

/** Länger, als eine Speicherschleife bis zur nächsten Version braucht (AUTOSAVE_DELAY.author: 3 s). */
const QUIET_MS = 5_000;

/** Danach entsteht keine weitere Version. */
const expectQuiet = async (page: Page, fileId: string) => {
  const version = await versionOf(page, fileId);
  await page.waitForTimeout(QUIET_MS);
  expect(await versionOf(page, fileId)).toBe(version);
  await expect(page.getByTestId("editor-status")).toHaveText("Gespeichert");
};

for (const editor of [word, sheet, slides, pdf]) {
  test(`${editor.name}, Rückgängig nach dem Speichern wird einmal gespeichert`, async ({
    page,
  }, testInfo) => {
    const { errors, fileId, has, version } = await typedAndStored(editor, page, testInfo);
    await button(page, "Rückgängig");
    await expectStored(page, async () => !(await has("Weg")));
    await expectQuiet(page, fileId);
    expect(await versionOf(page, fileId)).toBe(version + 1);
    expect(engineErrors(errors)).toEqual([]);
  });

  test(`${editor.name}, gleich viel Neues nach dem Rückgängig wird gespeichert`, async ({
    page,
  }, testInfo) => {
    const { errors, fileId, has, version } = await typedAndStored(editor, page, testInfo);
    // Gleich viele Tasten: Das Protokoll ist danach so lang wie vorher.
    await button(page, "Rückgängig");
    await editor.type(page, "Neu");
    await expectStored(page, async () => (await has("Neu")) && !(await has("Weg")));
    await expectQuiet(page, fileId);
    expect(await versionOf(page, fileId)).toBe(version + 1);
    expect(engineErrors(errors)).toEqual([]);
  });
}

for (const editor of [word, sheet, pdf]) {
  test(`${editor.name}, Rückgängig gleich nach dem Speichern von Hand`, async ({ page }, testInfo) => {
    const { fileId, has } = await typed(editor, page, testInfo);
    // Das Speichern lässt die Engine zuerst senden (editor-core send-pending.ts), das Rückgängig kürzt
    // also das Protokoll. Den Fall ohne Senden prüft editor-core word.test.ts.
    const stored = page.waitForResponse((response) => response.request().method() === "PUT");
    await button(page, "Speichern");
    await stored;
    await button(page, "Rückgängig");
    await expectStored(page, async () => !(await has("Weg")));
    await expectQuiet(page, fileId);
  });
}

/**
 * Das Relay erlaubt das Senden erst spät (`saveLock`), so lange wartet kein Speichern. Danach gibt es
 * nichts mehr zu senden, und im Protokoll steht nie etwas davon, dass die Version „Weg“ enthält.
 */
const holdSending = async (page: Page) => {
  const held: (() => void)[] = [];
  const relay = { holding: false };
  await page.context().routeWebSocket(/\/api\/collab\//, (socket) => {
    const server = socket.connectToServer();
    server.onMessage((message) => {
      if (relay.holding && String(message).includes('"type":"saveLock"'))
        held.push(() => socket.send(message));
      else socket.send(message);
    });
  });
  const hold = () => {
    relay.holding = true;
  };
  const release = () => {
    relay.holding = false;
    for (const send of held.splice(0)) send();
  };
  return { hold, release };
};

test("Rückgängig während eines Speicherns, dessen Antwort verloren geht, wird danach gespeichert", async ({
  page,
}, testInfo) => {
  // Der Server speichert die Kopie, aber der Editor erfährt es nicht (api/client.ts isLost).
  const kept = Promise.withResolvers<void>();
  const undone = Promise.withResolvers<void>();
  let lost = false;
  await page.route(/\/api\/files\/[^/]+\/content$/, async (route) => {
    if (lost || route.request().method() !== "PUT") return route.continue();
    lost = true;
    await route.fetch();
    kept.resolve();
    await undone.promise;
    await route.abort();
  });
  const { hold, release } = await holdSending(page);
  await openOwnFolder(page, testInfo);
  await sheet.open(page, collectErrors(page));
  const fileId = openFileId(page);
  const has = async (text: string) => (await sheet.stored(page, fileId)).includes(text);
  hold();
  await sheet.type(page, "Weg");
  await button(page, "Speichern");
  await kept.promise;
  expect(await has("Weg")).toBe(true);
  await button(page, "Rückgängig");
  release();
  await expect(page.getByTestId("editor-status")).toHaveAttribute("data-modified", "false");
  undone.resolve();
  await expectStored(page, async () => !(await has("Weg")));
  await expectQuiet(page, fileId);
});

for (const editor of [word, sheet]) {
  test(`${editor.name}, Rückgängig nach dem Speichern, bevor die Engine senden durfte`, async ({
    page,
  }, testInfo) => {
    const { hold, release } = await holdSending(page);
    await openOwnFolder(page, testInfo);
    await editor.open(page, collectErrors(page));
    const fileId = openFileId(page);
    const has = async (text: string) => (await editor.stored(page, fileId)).includes(text);
    hold();
    await editor.type(page, "Weg");
    await button(page, "Speichern");
    await expect.poll(() => has("Weg")).toBe(true);
    await button(page, "Rückgängig");
    release();
    await expectStored(page, async () => !(await has("Weg")));
    await expectQuiet(page, fileId);
  });
}

test("Wiederholen nach dem Rückgängig wird einmal gespeichert", async ({ page }, testInfo) => {
  const { fileId, has, version } = await typedAndStored(word, page, testInfo);
  await button(page, "Rückgängig");
  await expectStored(page, async () => !(await has("Weg")));
  await button(page, "Wiederholen");
  await expectStored(page, () => has("Weg"));
  await expectQuiet(page, fileId);
  expect(await versionOf(page, fileId)).toBe(version + 2);
});

for (const editor of [word, sheet]) {
  test(`${editor.name}, Rückgängig während eines Speicherns wird danach gespeichert`, async ({
    page,
  }, testInfo) => {
    // Das Speichern bleibt unterwegs, bis das Relay das Protokoll gekürzt hat. Wo es kürzt, hängt vom
    // Tippen ab: Auf einem langsamen Rechner geht „Weg“ in zwei Sendungen hinaus, und Rückgängig nimmt
    // nur die zweite zurück. Auch sie nennt einen `deleteIndex`, das Ende des Protokolls: kürzt nichts.
    const cut = new Promise<void>((resolve) => {
      let length = 0;
      page.on("websocket", (socket) =>
        socket.on("framesent", ({ payload }) => {
          const message = JSON.parse(String(payload)) as Record<string, unknown>;
          if (message.type !== "saveChanges") return;
          const from = typeof message.deleteIndex === "number" ? message.deleteIndex : length;
          if (from < length) resolve();
          length = from + (JSON.parse(String(message.changes)) as unknown[]).length;
        }),
      );
    });
    const uploading = page.waitForRequest((request) => request.method() === "PUT");
    await page.route(/\/api\/files\/[^/]+\/content$/, async (route) => {
      if (route.request().method() === "PUT") await cut;
      await route.continue();
    });

    const { fileId, has } = await typed(editor, page, testInfo);
    await uploading;
    await button(page, "Rückgängig");
    await cut;
    // Zuerst landet die Kopie von vorher, mit „Weg“; danach muss der neue Stand folgen.
    await expect.poll(() => versionOf(page, fileId)).toBeGreaterThan(1);
    await expectStored(page, async () => !(await has("Weg")));
    await expectQuiet(page, fileId);
    expect(await has("Weg")).toBe(false);
  });
}

for (const editor of [word, sheet, slides, pdf]) {
  test(`${editor.name}, wer direkt nach dem Rückgängig dazukommt, hat dasselbe Dokument`, async ({
    page,
    browser,
  }, testInfo) => {
    const { errors, fileId } = await typedAndStored(editor, page, testInfo);
    const ben = await joinRightAfterUndo(page, browser, testInfo);
    for (const copy of await copiesOf([page, ben.page], () => editor.stored(page, fileId)))
      expect(copy).not.toContain("Weg");
    expect(engineErrors([...errors, ...ben.errors])).toEqual([]);
  });
}

test("Wer nach dem Rückgängig kurz die Verbindung verliert, nimmt es trotzdem zurück, bevor jemand dazukommt", async ({
  page,
  browser,
}, testInfo) => {
  // Ihre Leitung reißt ab, bevor die Engine das Rückgängig sendet, und der Server merkt es nicht: Er
  // lässt Ben auf sie warten. Zurück ist sie mit einer neuen Verbindung.
  let line: WebSocketRoute | undefined;
  let down = false;
  let back = 0;
  await page.context().routeWebSocket(/\/api\/collab\//, (socket) => {
    if (down) return void socket.close();
    const server = socket.connectToServer();
    line = socket;
    let cut = false;
    socket.onMessage((message) => (cut ? undefined : server.send(message)));
    socket.onClose(() => {
      cut = true;
    });
  });
  const { fileId } = await typedAndStored(word, page, testInfo);
  const ben = await joinRightAfterUndo(page, browser, testInfo, async (joined) => {
    down = true;
    await line?.close();
    await joined();
    down = false;
    back = Date.now();
  });
  // Ohne ihre neue Verbindung wartete er die ganze Frist ab (joining.ts JOIN_WAIT_MS, 20 s).
  expect(Date.now() - back).toBeLessThan(15_000);
  for (const copy of await copiesOf([page, ben.page], () => word.stored(page, fileId)))
    expect(copy).not.toContain("Weg");
});

for (const editor of [word, sheet, pdf]) {
  test(`${editor.name}, Rückgängig nach einem Speichern, das nicht auf das Senden warten konnte, wird gespeichert, auch wenn jemand dazukommt`, async ({
    page,
    browser,
  }, testInfo) => {
    // Das Relay erlaubt das Senden erst nach dem Speichern: Die Version enthält „Weg“, das Protokoll noch
    // nicht. Gesendet und mit Ben wieder gestrichen, ist es so lang wie beim Speichern.
    const held: (() => void)[] = [];
    const relay = { holding: false };
    const sent = Promise.withResolvers<void>();
    await page.context().routeWebSocket(/\/api\/collab\//, (socket) => {
      const server = socket.connectToServer();
      server.onMessage((message) => {
        const { type } = JSON.parse(String(message)) as { type: string };
        if (relay.holding && type === "saveLock") held.push(() => socket.send(message));
        else socket.send(message);
        if (type === "unSaveLock" && held.length > 0 && !relay.holding) sent.resolve();
      });
    });
    await openOwnFolder(page, testInfo);
    await editor.open(page, collectErrors(page));
    const fileId = openFileId(page);
    const has = async (text: string) => (await editor.stored(page, fileId)).includes(text);
    // Ben steht vorher bereit: Dauerte sein Öffnen länger als die Pause vor dem Autosave (3 s), hielte
    // dessen Version „Weg“ schon mit dem Protokoll zusammen, und der Fall träte nicht ein.
    const ben = await openUpToAuth(page, browser, testInfo);
    await page.bringToFront();
    relay.holding = true;
    await editor.type(page, "Weg");
    await button(page, "Speichern");
    await expect.poll(() => has("Weg")).toBe(true);
    relay.holding = false;
    for (const send of held) send();
    await sent.promise;
    await button(page, "Rückgängig");
    await ben.enter();
    await expectEditorReady(ben.page, ben.errors);
    await expectStored(page, async () => !(await has("Weg")));
    await expectQuiet(page, fileId);
    await expect(ben.page.getByTestId("editor-status")).toHaveText("Gespeichert");
  });
}

for (const editor of [word, sheet]) {
  test(`${editor.name}, wer nach einer gegangenen Person dazukommt, hat dasselbe Dokument`, async ({
    page,
    browser,
  }, testInfo) => {
    // Die letzte Änderung ist von Ben, und Anna bearbeitet wieder allein.
    const { errors, fileId, has } = await typedAndStored(editor, page, testInfo);
    const ben = await openAs(browser, page.url(), testInfo);
    await page.bringToFront();
    await editor.type(page, "Neu");
    await expectStored(page, () => has("Neu"));
    await ben.page.bringToFront();
    await editor.type(ben.page, "Q");
    await expectStored(page, () => has("Q"));
    await ben.page.close();

    const carla = await joinRightAfterUndo(page, browser, testInfo);
    const [annas, carlas] = await copiesOf([page, carla.page], () => editor.stored(page, fileId));
    expect(carlas).toBe(annas);
    expect(engineErrors([...errors, ...ben.errors, ...carla.errors])).toEqual([]);
  });
}

test("Zu zweit, eine macht rückgängig, der andere tippt", async ({ page, browser }, testInfo) => {
  const { errors, fileId, has } = await typed(word, page, testInfo);
  const ben = await openAs(browser, page.url(), testInfo);
  await page.bringToFront();
  // Eine Taste: Zu zweit ist jedes Senden ein eigener Schritt für „Rückgängig“ (sdkjs
  // common/collaborativeHistory.js AddOwnChanges), und mehrere verteilten sich auf zwei.
  await word.type(page, "Q");
  await expectStored(page, () => has("Q"));

  await button(page, "Rückgängig");
  await ben.page.bringToFront();
  await word.type(ben.page, "Ben ");
  await expectStored(page, async () => (await has("Ben")) && !(await has("Q")));
  await expect(ben.page.getByTestId("editor-status")).toHaveText("Gespeichert");
  await expectQuiet(page, fileId);
  await expect(ben.page.getByTestId("editor-status")).toHaveText("Gespeichert");
  expect(engineErrors([...errors, ...ben.errors])).toEqual([]);
});
