import { expect, it } from "vitest";
import { ANNA, BEN, change, last, NOW, startJournaled } from "./journal-harness";

/**
 * Eine Betrachterin nimmt selbst zurück, was gestrichen wird (session.ts `takenBack`): Ihre Kopie stimmt.
 * Ihre `lastOtherSaveTime` bleibt dabei stehen (docscoapi.js `_updateChanges` ohne Änderungen).
 */
it("lässt eine Betrachterin nach einem kurzen Abriss zurück, wenn Ben vorher alles zurückgenommen hat", async () => {
  const server = await startJournaled();
  try {
    const file = server.addFile();
    server.setAccess((_file, user) => ({ version: 5, role: user === "anna" ? "view" : "edit" }));
    const ben = await server.join(file, BEN);
    const anna = await server.join(file, ANNA);
    server.hub.message(ben.id, { type: "isSaveLock", syncChangesIndex: 0 });
    server.hub.message(ben.id, change(["Hallo"]));
    server.hub.message(ben.id, { type: "isSaveLock", syncChangesIndex: 1 });
    server.hub.message(ben.id, { ...change([]), deleteIndex: 0 });
    // Die Engine der Betrachterin hat „Hallo“ wieder zurückgenommen.
    expect(last(anna.messages, "saveChanges")).toMatchObject({ changes: [], changesIndex: 0 });
    server.hub.close(anna.id);
    const back = await server.comeBack(file, ANNA, anna.id, { lastOtherSaveTime: NOW });
    expect(last(back.messages, "error")).toBeUndefined();
    expect(last(back.messages, "auth")).toMatchObject({ result: 1 });
  } finally {
    await server.stop();
  }
});

it("lässt sie nicht zurück, wenn sie das Zurücknehmen nicht mitbekam", async () => {
  const server = await startJournaled();
  try {
    const file = server.addFile();
    server.setAccess((_file, user) => ({ version: 5, role: user === "anna" ? "view" : "edit" }));
    const ben = await server.join(file, BEN);
    const anna = await server.join(file, ANNA);
    server.hub.message(ben.id, { type: "isSaveLock", syncChangesIndex: 0 });
    server.hub.message(ben.id, change(["Hallo"]));
    server.hub.close(anna.id);
    server.hub.message(ben.id, { type: "isSaveLock", syncChangesIndex: 1 });
    server.hub.message(ben.id, { ...change([]), deleteIndex: 0 });
    const back = await server.comeBack(file, ANNA, anna.id, { lastOtherSaveTime: NOW });
    expect(last(back.messages, "error")?.code).toBe(4004);
  } finally {
    await server.stop();
  }
});
