import { expect, it } from "vitest";
import { ANNA, BEN, change, last, NOW, startJournaled } from "./journal-harness";

it("lässt eine Betrachterin nicht zurück, die ein Zurücknehmen nicht mitbekam", async () => {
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

/** Ihre Leitung ist beim Streichen schon tot, der Server weiß es noch nicht: Sie zählt noch als dabei. */
it("lässt eine Betrachterin nicht zurück, deren Leitung beim Zurücknehmen schon tot war", async () => {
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
    server.hub.close(anna.id);
    const back = await server.comeBack(file, ANNA, anna.id, { lastOtherSaveTime: NOW });
    expect(last(back.messages, "error")?.code).toBe(4004);
  } finally {
    await server.stop();
  }
});

/** Dasselbe, und dann sind alle getrennt: Die Sitzung endet, und in der nächsten wüsste niemand mehr davon. */
it("lässt eine Betrachterin mit Zurückgenommenem auch nicht in die nächste Sitzung", async () => {
  const server = await startJournaled();
  try {
    const file = server.addFile();
    server.setAccess((_file, user) => ({ version: 5, role: user === "anna" ? "view" : "edit" }));
    const ben = await server.join(file, BEN);
    const anna = await server.join(file, ANNA);
    server.hub.message(ben.id, change(["Hallo"]));
    server.hub.message(ben.id, { ...change([]), deleteIndex: 0 });
    server.hub.close(anna.id);
    server.hub.close(ben.id);
    expect(server.hub.session(file)).toBeUndefined();
    const benBack = await server.comeBack(file, BEN, ben.id);
    expect(last(benBack.messages, "auth")?.result).toBe(1);
    const back = await server.comeBack(file, ANNA, anna.id, { lastOtherSaveTime: NOW });
    expect(last(back.messages, "error")?.code).toBe(4004);
  } finally {
    await server.stop();
  }
});
