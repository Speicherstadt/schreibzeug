import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ANNA, BEN, CARLA, change, type Journaled, startJournaled } from "./journal-harness";

let s: Journaled;
beforeEach(async () => {
  s = await startJournaled();
});
afterEach(() => s.stop());

type Save = {
  baseVersion: number;
  index: number;
  key: string;
  cuts: number;
  member: string;
  account: string;
};
type Joined = Awaited<ReturnType<Journaled["join"]>>;

/** Speichert `save` als `version`; das ist danach die neueste. */
const store = (file: string, version: number, save: Save) => {
  expect(s.hub.begin(file, save, version - 1)).toBe(true);
  s.hub.stored(file, version, save);
  s.setAccess(() => ({ version, role: "edit" }));
};

const carlasSave = (baseVersion: number, { id, key }: Joined): Save => ({
  baseVersion,
  index: 1,
  key,
  cuts: 0,
  member: id,
  account: CARLA.id,
});

/** Anna hat allein Version 6 mit ihrer ersten Änderung gespeichert; die Sitzung ist noch offen. */
const annaSaved = async () => {
  const file = s.addFile();
  const anna = await s.join(file, ANNA);
  s.hub.message(anna.id, change(["a1"]));
  const save: Save = { baseVersion: 5, index: 1, key: anna.key, cuts: 0, member: anna.id, account: ANNA.id };
  store(file, 6, save);
  return { file, anna, save };
};

describe("wer mehrmals speichert, bevor oder nachdem die Verbindung abreißt (#595)", () => {
  it("bringt den Rest hinein, auch nach mehreren Speichern in der Sitzung", async () => {
    const { file, anna, save } = await annaSaved();
    s.hub.message(anna.id, change(["a2"]));
    store(file, 7, { ...save, index: 2 });
    s.hub.close(anna.id);
    expect(s.hub.begin(file, { ...save, index: 2 }, 7)).toBe(true);
  });

  it("bringt ihn ein zweites Mal hinein, auch wenn sein Kanal da schon wieder verbunden ist", async () => {
    const { file, anna, save } = await annaSaved();
    s.hub.close(anna.id);
    store(file, 7, save);
    await s.open(file, ANNA);
    expect(s.hub.begin(file, save, 7)).toBe(true);
  });

  it("danach bleibt die Kopie der anderen aus derselben Sitzung draußen", async () => {
    const { file, anna, save } = await annaSaved();
    const ben = await s.join(file, BEN);
    s.hub.close(ben.id);
    s.hub.close(anna.id);
    // Carlas Änderung verfällt nach einer Stunde: Danach kennt das Relay keine beendete Sitzung mehr.
    const carla = await s.join(file, CARLA);
    s.hub.message(carla.id, change(["c1"]));
    s.hub.close(carla.id);
    s.fire();
    store(file, 7, save);
    expect(s.hub.begin(file, { ...save, member: ben.id, account: BEN.id }, 7)).toBe(false);
  });
});

it("eine Kopie bleibt draußen, wenn eine spätere Sitzung die neueste Version speicherte und dann verfiel", async () => {
  const { file, anna, save } = await annaSaved();
  s.hub.close(anna.id);
  const carla = await s.join(file, CARLA);
  s.hub.message(carla.id, change(["c1"]));
  store(file, 7, carlasSave(6, carla));
  s.hub.message(carla.id, change(["c2"]));
  s.hub.close(carla.id);
  s.fire();
  expect(s.hub.session(file)).toBeUndefined();
  expect(s.hub.begin(file, save, 7)).toBe(false);
});

for (const [when, isOpen] of [
  ["während sein Kanal verbunden war", true],
  ["als niemand die Datei offen hatte", false],
] as const)
  it(`kam ein Rest an, ${when}, speichert die nächste Sitzung wie jede andere`, async () => {
    const { file, anna, save } = await annaSaved();
    s.hub.close(anna.id);
    if (isOpen) await s.open(file, ANNA);
    store(file, 7, save);
    const carla = await s.join(file, CARLA);
    s.hub.message(carla.id, change(["c1"]));
    store(file, 8, carlasSave(7, carla));
    expect(s.hub.session(file)).toMatchObject({ baseVersion: 7, savedIndex: 1 });
    expect(s.hub.session(file)?.changes).toHaveLength(1);
  });
