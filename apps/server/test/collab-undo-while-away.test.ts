import { expect, it } from "vitest";
import { RESTORE_CODE } from "../src/collab/session";
import { ANNA, BEN, CARLA, change, last, NOW, startJournaled } from "./journal-harness";

/*
 * Ben ist getrennt, seine Kopie hat „alt“ von Anna. Sie ist allein und nimmt es zurück: Ihre Engine kürzt dann
 * das Protokoll (`deleteIndex`, sdkjs word/Editor/CollaborativeEditing.js Send_Changes). Seine Kopie passt nicht
 * mehr, egal ob die Kürzung vor oder nach ihm ankommt.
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

const ask = (server: Server, file: string, id: string) =>
  server.hub.message(id, { type: "isSaveLock", syncChangesIndex: server.hub.session(file)?.changes.length });

/** Anna schrieb „alt“, Ben bekam es und ist getrennt. */
const benAway = async (server: Server) => {
  const file = server.addFile();
  const anna = await server.join(file, ANNA);
  const ben = await server.join(file, BEN);
  ask(server, file, anna.id);
  server.hub.message(anna.id, change(["alt"]));
  server.hub.close(ben.id);
  const texts = () => server.hub.session(file)?.changes.map(({ change: text }) => JSON.parse(text));
  return { file, anna, ben, texts };
};

const UNDO = { ...change([]), deleteIndex: 0, unlock: true };

it("lässt niemanden mit Zurückgenommenem weiterarbeiten, der zurückkommt, während das Rückgängig unterwegs ist", () =>
  withServer(async (server) => {
    const { file, anna, ben, texts } = await benAway(server);
    // Sie fragt und sendet, bevor sie von Ben hört.
    ask(server, file, anna.id);
    const back = await server.comeBack(file, BEN, ben.id);
    server.hub.message(anna.id, { ...UNDO, changes: JSON.stringify(["neu"]) });
    expect(texts()).toEqual(["neu"]);
    expect(last(anna.messages, "error")).toBeUndefined();
    expect(last(back.messages, "error")?.code).toBe(RESTORE_CODE);
    // Seine Kopie zählt nicht mit, wenn sein Editor den Rest noch speichert.
    const key = server.hub.session(file)?.key ?? "";
    server.hub.message(back.id, { type: "close" });
    const save = { baseVersion: 5, key, index: 1, cuts: 0, member: back.id };
    expect(server.hub.begin(file, save)).toBe(false);
  }));

it("lässt weiter zu zweit arbeiten, wenn das Speichern unterwegs nichts zurücknimmt", () =>
  withServer(async (server) => {
    const { file, anna, ben, texts } = await benAway(server);
    ask(server, file, anna.id);
    const back = await server.comeBack(file, BEN, ben.id);
    server.hub.message(anna.id, { ...change(["neu"]), deleteIndex: 1, unlock: true });
    expect(texts()).toEqual(["alt", "neu"]);
    expect(last(back.messages, "error")).toBeUndefined();
    expect(last(back.messages, "saveChanges")?.changes).toHaveLength(1);
  }));

it("lässt niemanden mit Zurückgenommenem in die nächste Sitzung, wenn die andere Person schon gegangen ist", () =>
  withServer(async (server) => {
    const { file, anna, ben } = await benAway(server);
    ask(server, file, anna.id);
    server.hub.message(anna.id, UNDO);
    server.hub.close(anna.id);
    expect(server.hub.session(file)).toBeUndefined();
    const { key } = await server.open(file, ANNA);
    const back = await server.comeBack(file, BEN, ben.id, { lastOtherSaveTime: NOW });
    expect(last(back.messages, "auth")).toBeUndefined();
    expect(last(back.messages, "error")?.code).toBe(RESTORE_CODE);
    // Auch als letztes Speichern kommt das Zurückgenommene nicht wieder in die Datei.
    expect(server.hub.begin(file, { baseVersion: 5, key, index: 1, cuts: 0, member: ben.id })).toBe(false);
  }));

it("lässt ihn auch nicht hinein, wenn das Rückgängig erst ankam, als jemand Drittes dazukam", () =>
  withServer(async (server) => {
    const { file, anna, ben, texts } = await benAway(server);
    const carla = await server.open(file, CARLA);
    server.hub.message(carla.id, { type: "auth", user: { id: "carla" }, openCmd: { url: "blob:carla" } });
    // Annas Engine stellt um und kürzt dabei, ohne zu speichern (common/apiBase.js _unlockDocument).
    server.hub.message(anna.id, { type: "unLockDocument", isSave: false, unlock: true, deleteIndex: 0 });
    expect(texts()).toEqual([]);
    server.hub.close(carla.id);
    server.hub.close(anna.id);
    const back = await server.comeBack(file, BEN, ben.id, { lastOtherSaveTime: NOW });
    expect(last(back.messages, "error")?.code).toBe(RESTORE_CODE);
  }));

it("lässt nach einem Rückgängig weiter zurück, wer bis zum Ende da war", () =>
  withServer(async (server) => {
    const { file, anna } = await benAway(server);
    ask(server, file, anna.id);
    server.hub.message(anna.id, UNDO);
    server.hub.close(anna.id);
    const back = await server.comeBack(file, ANNA, anna.id, { lastOtherSaveTime: 0 });
    expect(last(back.messages, "auth")?.result).toBe(1);
  }));

it("merkt sich das auch über einen Neustart des Servers", () =>
  withServer(async (server) => {
    const { file, anna, ben } = await benAway(server);
    ask(server, file, anna.id);
    server.hub.message(anna.id, UNDO);
    server.restart();
    server.fire(); // Niemand kam zurück: Die Sitzung endet.
    expect(server.hub.session(file)).toBeUndefined();
    const back = await server.comeBack(file, BEN, ben.id, { lastOtherSaveTime: NOW });
    expect(last(back.messages, "error")?.code).toBe(RESTORE_CODE);
    const again = await server.comeBack(file, ANNA, anna.id, { lastOtherSaveTime: 0 });
    expect(last(again.messages, "auth")?.result).toBe(1);
  }));

it("lässt ihn auch nach einem Neustart nicht in dieselbe Sitzung zurück, die andere Person schon", () =>
  withServer(async (server) => {
    const { file, anna, ben } = await benAway(server);
    ask(server, file, anna.id);
    server.hub.message(anna.id, UNDO);
    server.restart();
    const back = await server.comeBack(file, BEN, ben.id, { lastOtherSaveTime: NOW });
    expect(last(back.messages, "error")?.code).toBe(RESTORE_CODE);
    const again = await server.comeBack(file, ANNA, anna.id, { lastOtherSaveTime: 0 });
    expect(last(again.messages, "auth")?.result).toBe(1);
  }));
