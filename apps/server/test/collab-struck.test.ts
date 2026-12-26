import { expect, it } from "vitest";
import { RESTORE_CODE } from "../src/collab/session";
import { ANNA, BEN, change, last, NOW, startJournaled } from "./journal-harness";

/** Anna bekam „alt“ beim Beitritt; Ben nahm es zurück, und später noch etwas, das sie nie sah. */
const holdingStruck = async () => {
  const server = await startJournaled();
  try {
    const file = server.addFile();
    const ben = await server.join(file, BEN);
    const save = (message: object) => {
      server.hub.message(ben.id, {
        type: "isSaveLock",
        syncChangesIndex: server.hub.session(file)?.changes.length,
      });
      server.hub.message(ben.id, message as never);
    };
    save(change(["alt"]));
    const anna = await server.join(file, ANNA);
    server.hub.close(anna.id);
    save({ ...change([]), deleteIndex: 0 });
    server.advance(5000);
    save(change(["neu"]));
    save({ ...change([]), deleteIndex: 0 });
    const back = await server.comeBack(file, ANNA, anna.id, { lastOtherSaveTime: NOW });
    return last(back.messages, "error")?.code;
  } finally {
    await server.stop();
  }
};

it("lässt niemanden zurück, der Zurückgenommenes hält, auch wenn später noch etwas zurückgenommen wurde", async () => {
  expect(await holdingStruck()).toBe(RESTORE_CODE);
});

/** Anna und Ben bearbeiten beide; `save` speichert als eine von beiden. */
const together = async (between: "getrennt" | "verbunden", annaFirst: boolean) => {
  const server = await startJournaled();
  try {
    const file = server.addFile();
    const anna = await server.join(file, ANNA);
    const save = (id: string, message: object) => {
      server.hub.message(id, {
        type: "isSaveLock",
        syncChangesIndex: server.hub.session(file)?.changes.length,
      });
      server.hub.message(id, message as never);
    };
    if (annaFirst) {
      save(anna.id, change(["eigenes"]));
      save(anna.id, { ...change([]), deleteIndex: 0 });
    }
    // Erst jetzt: Ihre Engine kürzt nur, solange sie allein bearbeitet.
    const ben = await server.join(file, BEN);
    server.advance(5000);
    save(ben.id, change(["fremdes"]));
    if (between === "getrennt") server.hub.close(anna.id);
    save(ben.id, { ...change([]), deleteIndex: 0 });
    if (between === "verbunden") server.hub.close(anna.id);
    const back = await server.comeBack(file, ANNA, anna.id, { lastOtherSaveTime: NOW + 5000 });
    return last(back.messages, "error")?.code;
  } finally {
    await server.stop();
  }
};

it("lässt niemanden zurück, der Fremdes hält, auch wenn vorher Eigenes gestrichen wurde", async () => {
  expect(await together("getrennt", true)).toBe(RESTORE_CODE);
});

it("lässt niemanden zurück, der bearbeitet und beim Streichen dabei war: Die Engine nimmt es nicht zurück", async () => {
  expect(await together("verbunden", false)).toBe(RESTORE_CODE);
});
