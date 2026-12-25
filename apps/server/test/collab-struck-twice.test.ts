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
