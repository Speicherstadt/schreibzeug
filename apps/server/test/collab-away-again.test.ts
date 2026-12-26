import { expect, it } from "vitest";
import { ANNA, change, last, startJournaled } from "./journal-harness";

/*
 * Anna ist allein und verliert die Verbindung immer wieder. Ihre Engine nennt jedes Mal die Kennung ihres
 * ersten Beitritts (sdkjs common/docscoapi.js `_onAuth` setzt `_id` nur einmal), auch wenn das Relay ihr seither neue gab.
 */

type Server = Awaited<ReturnType<typeof startJournaled>>;

const withServer = async (run: (server: Server) => Promise<void>) => {
  const server = await startJournaled();
  try {
    await run(server);
  } finally {
    await server.stop();
  }
};

/** Sie tippt, und ihr Editor speichert alles als neue Version. */
const typeAndStore = (server: Server, file: string, id: string, version: number) => {
  const changes = server.hub.session(file)?.changes ?? [];
  server.hub.message(id, { type: "isSaveLock", syncChangesIndex: changes.length });
  server.hub.message(id, change(["neu"]));
  const { baseVersion = 0, key = "", cuts = 0 } = server.hub.session(file) ?? {};
  const save = { baseVersion, key, index: changes.length + 1, cuts, member: id };
  expect(server.hub.begin(file, save)).toBe(true);
  server.hub.stored(file, version, save);
  server.setAccess(() => ({ version, role: "edit" }));
};

it.each([
  ["die Sitzung endet gleich", false],
  ["der Server startet neu, und die Sitzung endet dann", true],
])(
  "lässt auch nach dem zweiten Abriss zurück, wer dazwischen getippt und gespeichert hat: %s",
  (_name, restarts) =>
    withServer(async (server) => {
      const file = server.addFile();
      const anna = await server.join(file, ANNA);
      server.hub.close(anna.id);
      const back = await server.comeBack(file, ANNA, anna.id, { lastOtherSaveTime: 0 });
      typeAndStore(server, file, back.id, 6);
      if (restarts) {
        server.restart();
        server.fire();
      } else server.hub.close(back.id);
      expect(server.hub.session(file)).toBeUndefined();
      const again = await server.comeBack(file, ANNA, anna.id, { lastOtherSaveTime: 0 });
      expect(last(again.messages, "error")).toBeUndefined();
      expect(last(again.messages, "auth")?.result).toBe(1);
    }),
);

it("lässt auch nach vielen Abrissen noch zurück", () =>
  withServer(async (server) => {
    const file = server.addFile();
    const anna = await server.join(file, ANNA);
    const drops = Array.from({ length: 60 }, (_, at) => at);
    await drops.reduce(async (before, _) => {
      server.hub.close(await before);
      const back = await server.comeBack(file, ANNA, anna.id, { lastOtherSaveTime: 0 });
      expect(last(back.messages, "auth")?.result).toBe(1);
      return back.id;
    }, Promise.resolve(anna.id));
  }));
