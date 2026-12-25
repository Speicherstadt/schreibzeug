/** Angriffe auf das Bestätigen schon angekommener Änderungen (resend.ts), aus Sicht veränderter Clients. */
import { describe, expect, it } from "vitest";
import { RESTORE_CODE } from "../src/collab/session";
import { ANNA, BEN, CARLA, change, type Journaled, last, startJournaled } from "./journal-harness";

const inSession = async (run: (server: Journaled, file: string) => Promise<void>) => {
  const server = await startJournaled();
  try {
    await run(server, server.addFile());
  } finally {
    await server.stop();
  }
};
const texts = (server: Journaled, file: string) =>
  server.hub.session(file)?.changes.map(({ change: text }) => JSON.parse(text));
const ask = (server: Journaled, id: string, syncChangesIndex: unknown = 0) =>
  server.hub.message(id, { type: "isSaveLock", syncChangesIndex });
const AGAIN = { reSave: 2 };
/** Carla (Angreiferin) ist zurück, ihre Änderung steht im Protokoll, Ben hat danach gespeichert. */
const behindBen = async (server: Journaled, file: string) => {
  const ben = await server.join(file, BEN);
  const first = await server.join(file, CARLA);
  ask(server, first.id);
  server.hub.message(first.id, change(["carla"]));
  server.hub.close(first.id);
  const carla = await server.comeBack(file, CARLA, first.id);
  ask(server, ben.id, 1);
  server.hub.message(ben.id, change(["ben"]));
  return { ben, carla };
};

describe("Angriff: Bestätigen statt Ablehnen", () => {
  // Als Rohtext, weil JSON.parse aus 1e999 Infinity macht.
  const odd = [
    "-1",
    "-0.5",
    "-1e999",
    "0",
    "0.5",
    "1",
    "1.5",
    "2",
    "1e999",
    "null",
    '"0"',
    "[0]",
    "{}",
    "true",
  ];
  it.each(odd)("streicht mit deleteIndex %s nichts von Ben", (value) =>
    inSession(async (server, file) => {
      for (const changes of ["[]", '["carla"]', '["neu"]', "kaputt", '["carla","ben"]'])
        for (const end of [true, false])
          for (const heard of ["-1", "0", "1e999", "null", '"x"']) {
            const f = server.addFile(`${changes}${end}${heard}.docx`);
            const { ben, carla } = await behindBen(server, f);
            if (heard !== "null") ask(server, ben.id, 2);
            server.hub.message(carla.id, JSON.parse(`{"type":"isSaveLock","syncChangesIndex":${heard}}`));
            const heardBefore = ben.messages.length;
            server.hub.message(carla.id, {
              ...JSON.parse(`{"type":"saveChanges","deleteIndex":${value}}`),
              changes,
              startSaveChanges: true,
              endSaveChanges: end,
              releaseLocks: true,
              ...AGAIN,
            });
            const log = texts(server, f) ?? [];
            expect(log.slice(0, 2), `${changes} ${end} ${heard}`).toEqual(["carla", "ben"]);
            expect(log.length).toBe(2);
            const told = ben.messages.slice(heardBefore).filter((m) => m.type === "saveChanges");
            // Ein leeres Speichern geht weiter an alle, wie immer: Es kürzt und ändert nichts.
            expect(told.every((m) => (m.changes as unknown[]).length === 0 && m.changesIndex === 2)).toBe(
              true,
            );
          }
      void file;
    }),
  );

  it("löst weder die Speichersperre noch die Zellsperre von Ben", () =>
    inSession(async (server, file) => {
      const { ben, carla } = await behindBen(server, file);
      server.hub.message(ben.id, { type: "getLock", block: ["p1"] });
      ask(server, ben.id, 2);
      ask(server, carla.id, -1);
      server.hub.message(carla.id, { ...change(["carla"]), ...AGAIN, releaseLocks: true });
      expect(last(carla.messages, "unSaveLock")).toBeDefined();
      expect(Object.values(server.hub.session(file)?.locks ?? {}).map(({ user }) => user)).toEqual(["ben1"]);
      expect(server.hub.session(file)?.saveLock.held?.user).toBe("ben1");
    }));

  it("lässt eine Betrachterin nichts bestätigen, sperren oder merken, auch mit alter Kennung", () =>
    inSession(async (server, file) => {
      const { carla } = await behindBen(server, file);
      server.setAccess((_file, user) => ({ version: 5, role: user === "carla" ? "view" : "edit" }));
      await server.hub.revalidate();
      const seen = carla.messages.length;
      const before = JSON.stringify(server.hub.session(file)?.saveLock);
      for (const id of [carla.id, (await server.comeBack(file, CARLA, carla.id)).id]) {
        ask(server, id, -1);
        server.hub.message(id, { ...change(["carla"]), ...AGAIN, releaseLocks: true, deleteIndex: 0 });
        server.hub.message(id, { ...change(["carla"]), ...AGAIN });
      }
      expect(carla.messages).toHaveLength(seen);
      expect(texts(server, file)).toEqual(["carla", "ben"]);
      expect(server.hub.session(file)?.saveLock.unanswered ?? []).toEqual([]);
      expect(server.hub.session(file)?.saveLock.held).toEqual(JSON.parse(before).held);
    }));

  it("lässt nach dem Entzug der Rechte nichts mehr zu", () =>
    inSession(async (server, file) => {
      const { carla } = await behindBen(server, file);
      server.setAccess((_file, user) => (user === "carla" ? null : { version: 5, role: "edit" }));
      await server.hub.revalidate();
      const seen = carla.messages.length;
      ask(server, carla.id, -1);
      server.hub.message(carla.id, { ...change(["carla"]), ...AGAIN });
      expect(carla.messages).toHaveLength(seen);
      expect((await server.open(file, CARLA)).refused).toBe(true);
    }));

  it("hinterlässt in der Sitzung nichts, so oft sich jemand auf derselben Verbindung anmeldet", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      for (let n = 0; n < 20; n++) {
        server.hub.message(anna.id, { type: "auth" });
        server.hub.message(anna.id, { type: "auth", sessionId: anna.id });
        ask(server, anna.id, -1);
      }
      const { unanswered = [] } = server.hub.session(file)?.saveLock ?? {};
      expect(server.hub.session(file)?.issued).toHaveLength(1);
      expect(unanswered.length).toBeLessThanOrEqual(1);
    }));

  it("verschluckt keine Änderung von Anna, weil Ben seine eigene zurücknimmt, während sie weg ist", () =>
    inSession(async (server, file) => {
      const anna = await server.join(file, ANNA);
      const ben = await server.join(file, BEN);
      ask(server, anna.id, 0);
      server.hub.message(anna.id, change(["Entf"]));
      ask(server, ben.id, 1);
      server.hub.message(ben.id, change(["ben"]));
      // Anna hat Bens Änderung gehört (2) und fragt; ihr zweites „Entf“ geht mit der Verbindung verloren.
      ask(server, anna.id, 2);
      server.hub.close(anna.id);
      server.hub.message(ben.id, { type: "unLockDocument", isSave: true, deleteIndex: 1 });
      const back = await server.comeBack(file, ANNA, anna.id);
      ask(server, back.id, 2);
      server.hub.message(back.id, { ...change(["Entf"]), ...AGAIN });
      // Sicher ist beides: Sie muss neu öffnen, oder ihre Änderung steht im Protokoll. Nur nicht bestätigt und weg.
      const reopens = last(back.messages, "error")?.code === RESTORE_CODE;
      if (!reopens) expect(texts(server, file)).toEqual(["Entf", "Entf"]);
    }));
});
