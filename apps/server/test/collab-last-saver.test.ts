import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SAVE_LOCK_MS } from "../src/collab/save-lock";
import { ANNA, BEN, CARLA, change, type Journaled, last, startJournaled } from "./journal-harness";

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

/** Speichert `save` als `version`; das ist danach die neueste. */
const store = (file: string, version: number, save: Save) => {
  expect(s.hub.begin(file, save, version - 1)).toBe(true);
  s.hub.stored(file, version, save);
  s.setAccess(() => ({ version, role: "edit" }));
};

/** Anna hat allein Version 6 gespeichert und tippt weiter; bevor das gesendet ist, reißt die Verbindung ab. */
const annaBrokenOff = async () => {
  const file = s.addFile();
  const anna = await s.join(file, ANNA);
  s.hub.message(anna.id, change(["a1"]));
  const save: Save = { baseVersion: 5, index: 1, key: anna.key, cuts: 0, member: anna.id, account: ANNA.id };
  store(file, 6, save);
  s.hub.close(anna.id);
  return { file, save };
};

/** Zu zweit an Version 5, Ben hat Version 6 mit dem ganzen Protokoll gespeichert; dann reißt es beiden ab. */
const bensVersion = async () => {
  const file = s.addFile();
  const anna = await s.join(file, ANNA);
  const ben = await s.join(file, BEN);
  s.hub.message(ben.id, change(["b1"]));
  const from = { baseVersion: 5, index: 1, key: anna.key, cuts: 0 };
  store(file, 6, { ...from, member: ben.id, account: BEN.id });
  s.hub.close(ben.id);
  s.hub.close(anna.id);
  return {
    file,
    annas: { ...from, member: anna.id, account: ANNA.id },
    bens: { ...from, member: ben.id, account: BEN.id },
  };
};

describe("wer die neueste Version gespeichert hat, bringt seinen Rest nach einem Abriss noch hinein (#595)", () => {
  it("solange niemand die Datei wieder geöffnet hat", async () => {
    const { file, save } = await annaBrokenOff();
    expect(s.hub.begin(file, save, 6)).toBe(true);
  });

  it("auch wenn sein Kanal schon wieder verbunden ist; wer danach öffnet, bekommt die neue Version", async () => {
    const { file, save } = await annaBrokenOff();
    const back = await s.open(file, ANNA);
    expect(back.messages[0]).toMatchObject({ baseVersion: 6 });
    store(file, 7, save);
    expect(last(back.messages, "schreibzeug:session")).toMatchObject({ baseVersion: 7 });
    expect((await s.join(file, CARLA)).messages[0]).toMatchObject({ baseVersion: 7 });
    expect(s.hub.session(file)).toMatchObject({ baseVersion: 7, changes: [] });
  });

  it("auch wenn die Verbindung ein zweites Mal abreißt", async () => {
    const { file, save } = await annaBrokenOff();
    s.hub.close((await s.open(file, ANNA)).id);
    expect(s.hub.begin(file, save, 6)).toBe(true);
    s.hub.abandon(file);
    await s.open(file, ANNA);
    expect(s.hub.begin(file, save, 6)).toBe(true);
  });

  it("auch mehrmals, und unter der Kennung, die er nach einer Unterbrechung bekam", async () => {
    const { file, save } = await annaBrokenOff();
    store(file, 7, save);
    store(file, 8, save);

    const other = s.addFile("zweite.docx");
    s.setAccess(() => ({ version: 5, role: "edit" }));
    const anna = await s.join(other, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    store(other, 6, { ...save, key: anna.key, member: anna.id, account: ANNA.id });
    s.setAccess(() => ({ version: 5, role: "edit" }));
    const ben = await s.join(other, BEN); // hält die Sitzung offen
    s.hub.close(anna.id);
    const back = await s.comeBack(other, ANNA, anna.id, { lastOtherSaveTime: -1 });
    expect(last(back.messages, "auth")).toMatchObject({ result: 1 });
    s.hub.close(ben.id);
    s.hub.close(back.id);
    expect(s.hub.begin(other, { ...save, key: anna.key, member: back.id, account: ANNA.id }, 6)).toBe(true);
  });

  it("auch wenn jemand die Datei inzwischen nur geöffnet und geschlossen hat oder nur ansieht", async () => {
    const { file, save } = await annaBrokenOff();
    s.hub.close((await s.join(file, CARLA)).id);
    expect(s.hub.begin(file, save, 6)).toBe(true);
    s.hub.abandon(file);

    s.setAccess((_, user) => ({ version: 6, role: user === CARLA.id ? "view" : "edit" }));
    const carla = await s.join(file, CARLA);
    expect(s.hub.begin(file, save, 6)).toBe(true);
    s.hub.stored(file, 7, save);
    expect(last(carla.messages, "schreibzeug:session")).toMatchObject({ baseVersion: 7 });
  });

  it("auch wenn die Sitzung mit Ungespeichertem verfiel und seither jemand hineinsah", async () => {
    const { file, save } = await annaBrokenOff();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a2"]));
    const hers = { ...save, baseVersion: 6, key: anna.key, member: anna.id, account: ANNA.id };
    store(file, 7, hers);
    s.hub.message(anna.id, change(["a3"]));
    s.hub.close(anna.id);
    s.fire();
    s.hub.close((await s.join(file, CARLA)).id);
    expect(s.hub.begin(file, { ...hers, index: 2 }, 7)).toBe(true);
  });
});

describe("eine Kopie, die den Text anderer verdrängen könnte, bleibt draußen", () => {
  it("wenn jemand anderes die neueste Version gespeichert hat: Sie kann nie Gesendetes halten", async () => {
    const { file, annas, bens } = await bensVersion();
    expect(s.hub.begin(file, annas, 6)).toBe(false);
    const back = await s.open(file, ANNA);
    expect(s.hub.begin(file, annas, 6)).toBe(false);
    // Annas Kanal könnte auch ein Tab sein, der die Datei lädt: So lange bleibt auch Bens Rest draußen.
    expect(s.hub.begin(file, bens, 6)).toBe(false);
    s.hub.close(back.id);
    store(file, 7, bens);
    expect(s.hub.begin(file, annas, 7)).toBe(false);
  });

  it("auch nachdem jemand die Datei geöffnet und wieder geschlossen hat", async () => {
    const { file, annas } = await bensVersion();
    s.hub.close((await s.join(file, CARLA)).id);
    expect(s.hub.begin(file, annas, 6)).toBe(false);
  });

  it("wenn jemand anderes die neueste Version unter seiner Kennung gespeichert hat", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    const annas: Save = {
      baseVersion: 5,
      index: 0,
      key: anna.key,
      cuts: 0,
      member: anna.id,
      account: ANNA.id,
    };
    store(file, 6, { ...annas, account: BEN.id }); // Annas Kennung steht in `participants`
    s.hub.close(ben.id);
    s.hub.close(anna.id);
    expect(s.hub.begin(file, annas, 6)).toBe(false);
  });

  it("wenn sie abgelehnt wurde und ihr eine Änderung fehlt, die sie mitzählt", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    // Annas Engine hängt über die Zeit der Sperre; Ben speichert, Annas Speichern kommt zu spät (4004).
    s.hub.message(anna.id, { type: "isSaveLock" });
    s.advance(SAVE_LOCK_MS);
    s.hub.message(ben.id, { type: "isSaveLock" });
    s.hub.message(ben.id, change(["ben"]));
    const bens: Save = { baseVersion: 5, index: 1, key: ben.key, cuts: 0, member: ben.id, account: BEN.id };
    store(file, 6, bens);
    s.hub.message(anna.id, change(["anna"]));
    s.hub.close(ben.id);
    s.hub.close(anna.id);
    expect(s.hub.begin(file, { ...bens, member: anna.id, account: ANNA.id }, 6)).toBe(false);
  });

  it("wenn jemand anderes die Datei gerade lädt oder bearbeitet", async () => {
    const { file, save } = await annaBrokenOff();
    const carla = await s.open(file, CARLA);
    expect(s.hub.begin(file, save, 6)).toBe(false);
    s.hub.message(carla.id, { type: "auth", user: { id: CARLA.id } });
    expect(s.hub.begin(file, save, 6)).toBe(false);
    s.hub.message(carla.id, change(["c1"]));
    s.hub.close(carla.id); // Carlas Änderung wartet ungespeichert
    expect(s.hub.begin(file, save, 6)).toBe(false);
  });

  it("wenn sie selbst in einem zweiten Tab weiterschreibt", async () => {
    const { file, save } = await annaBrokenOff();
    await s.join(file, ANNA);
    expect(s.hub.begin(file, save, 6)).toBe(false);
  });

  it("wenn jemand in einer späteren Sitzung gespeichert hat, auch wenn die Datei niemand offen hat", async () => {
    const { file, save } = await annaBrokenOff();
    const carla = await s.join(file, CARLA);
    s.hub.message(carla.id, change(["c1"]));
    store(file, 7, {
      baseVersion: 6,
      index: 1,
      key: carla.key,
      cuts: 0,
      member: carla.id,
      account: CARLA.id,
    });
    s.hub.close(carla.id);
    expect(s.hub.session(file)).toBeUndefined();
    expect(s.hub.begin(file, save, 7)).toBe(false);
  });

  it("wenn die Datei von außen eine neue Version bekam", async () => {
    const { file, save } = await annaBrokenOff();
    expect(s.hub.begin(file, save, 7)).toBe(false);
    expect(s.hub.begin(file, save)).toBe(false);
  });

  it("wenn sie von niemandem, von jemand Fremdem oder aus einer anderen Sitzung kommt", async () => {
    const { file, save } = await annaBrokenOff();
    expect(s.hub.begin(file, { ...save, member: undefined }, 6)).toBe(false);
    expect(s.hub.begin(file, { ...save, member: crypto.randomUUID() }, 6)).toBe(false);
    expect(s.hub.begin(file, { ...save, key: crypto.randomUUID() }, 6)).toBe(false);
  });

  it("nach einem Neustart: Wer gespeichert hat, weiß das Relay dann nicht mehr", async () => {
    const { file, save } = await annaBrokenOff();
    s.restart();
    expect(s.hub.begin(file, save, 6)).toBe(false);
  });
});

it("ein gescheitertes Speichern lässt die nächste Sitzung in Ruhe", async () => {
  const { file, save } = await annaBrokenOff();
  await s.open(file, ANNA);
  expect(s.hub.begin(file, save, 6)).toBe(true);
  s.hub.abandon(file);
  const carla = await s.join(file, CARLA);
  s.hub.message(carla.id, change(["c1"]));
  store(file, 7, { baseVersion: 6, index: 1, key: carla.key, cuts: 0, member: carla.id, account: CARLA.id });
  expect(s.hub.session(file)).toMatchObject({ baseVersion: 6, savedIndex: 1 });
});

it("wer noch nichts gespeichert hat, macht nach einem Abriss in seiner Sitzung weiter", async () => {
  const file = s.addFile();
  const anna = await s.join(file, ANNA);
  s.hub.close(anna.id);
  expect(
    s.hub.begin(
      file,
      { baseVersion: 5, index: 0, key: anna.key, cuts: 0, member: anna.id, account: ANNA.id },
      5,
    ),
  ).toBe(false);
  const back = await s.comeBack(file, ANNA, anna.id);
  expect(last(back.messages, "auth")).toMatchObject({ result: 1 });
});

/** Speichert, wenn das Relay die Kopie nimmt; die Nummer der Version, die danach die neueste ist. */
const tryToStore = (file: string, newest: number, save: Save): number => {
  if (!s.hub.begin(file, save, newest)) return newest;
  s.hub.stored(file, newest + 1, save);
  s.setAccess(() => ({ version: newest + 1, role: "edit" }));
  return newest + 1;
};

describe("ein Rest, der nachträglich ankam", () => {
  it("bleibt, wenn danach jemand seine Kopie der Version davor speichert", async () => {
    const { file, save } = await annaBrokenOff();
    // Ben hat Version 6 schon geöffnet, als Annas Kanal wiederkommt: Ihr Rest wird abgelehnt, ihr Tab bleibt offen.
    const ben = await s.join(file, BEN);
    const back = await s.open(file, ANNA);
    expect(tryToStore(file, 6, save)).toBe(6);
    // Ben tippt; seine Verbindung reißt ab, bevor die Engine gesendet hat, und bleibt weg.
    s.hub.close(ben.id);
    // Anna drückt noch einmal auf Speichern und schließt den Tab.
    expect(tryToStore(file, 6, save)).toBe(7);
    s.hub.close(back.id);
    // Bens Netz ist wieder da, er drückt Speichern: Seine Kopie beruht auf Version 6, Annas Rest fehlt ihr.
    const bens = { baseVersion: 6, index: 0, key: ben.key, cuts: 0, member: ben.id, account: BEN.id };
    expect(s.hub.begin(file, bens, 7)).toBe(false);
  });

  it("bleibt auch, wenn dazwischen jemand die Datei nur geöffnet und geschlossen hat", async () => {
    const { file, save } = await annaBrokenOff();
    const ben = await s.join(file, BEN);
    s.hub.close(ben.id);
    expect(tryToStore(file, 6, save)).toBe(7);
    s.hub.close((await s.join(file, CARLA)).id);
    expect(
      s.hub.begin(
        file,
        { baseVersion: 6, index: 0, key: ben.key, cuts: 0, member: ben.id, account: BEN.id },
        7,
      ),
    ).toBe(false);
  });

  it("ist auch nach einem Neustart die Version, die alle öffnen", async () => {
    const { file, save } = await annaBrokenOff();
    await s.open(file, ANNA);
    store(file, 7, save);
    s.restart();
    expect((await s.join(file, CARLA)).messages[0]).toMatchObject({ baseVersion: 7 });
    expect(s.hub.session(file)).toMatchObject({ baseVersion: 7, changes: [] });
  });
});

describe("nimmt jemand etwas zurück, nachdem die neueste Version alles hielt", () => {
  const both = async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    s.hub.message(anna.id, change(["a1"]));
    const save: Save = {
      baseVersion: 5,
      index: 1,
      key: anna.key,
      cuts: 0,
      member: anna.id,
      account: ANNA.id,
    };
    store(file, 6, save);
    return { file, anna, ben, save };
  };
  const undo = { ...change([]), deleteIndex: 1 };

  it("bleibt eine Kopie draußen, die es noch hält: Sein Editor war beim Zurücknehmen getrennt", async () => {
    const { file, anna, ben, save } = await both();
    s.hub.message(ben.id, change(["b1"]));
    s.hub.close(anna.id);
    s.hub.message(ben.id, undo);
    s.hub.close(ben.id);
    expect(s.hub.begin(file, { ...save, index: 2 }, 6)).toBe(false);
  });

  it("ebenso, wenn sein Editor dabei noch verbunden war", async () => {
    const { file, anna, ben, save } = await both();
    s.hub.message(ben.id, change(["b1"]));
    s.hub.message(ben.id, undo);
    s.hub.close(ben.id);
    s.hub.close(anna.id);
    expect(s.hub.begin(file, { ...save, index: 2 }, 6)).toBe(false);
  });

  it("kommt der Rest an, wenn er es nie bekommen hat", async () => {
    const { file, anna, ben, save } = await both();
    s.hub.close(anna.id);
    s.hub.message(ben.id, change(["b1"]));
    s.hub.message(ben.id, undo);
    s.hub.close(ben.id);
    expect(s.hub.begin(file, save, 6)).toBe(true);
  });
});

describe("die Regeln im Einzelnen", () => {
  it("eine Kopie, die weniger hält als die eigene neueste Version, bleibt draußen", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    s.hub.message(anna.id, change(["a2"]));
    const save: Save = {
      baseVersion: 5,
      index: 2,
      key: anna.key,
      cuts: 0,
      member: anna.id,
      account: ANNA.id,
    };
    store(file, 6, save);
    s.hub.close(anna.id);
    expect(s.hub.begin(file, { ...save, index: 1 }, 6)).toBe(false);
  });

  it("verfiel Gesendetes nach einer Stunde, zählt die Kopie, die es noch hält, auch von jemand anderem", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    s.hub.message(anna.id, change(["a1"]));
    const from = { baseVersion: 5, key: anna.key, cuts: 0 };
    store(file, 6, { ...from, index: 1, member: anna.id, account: ANNA.id });
    s.hub.message(ben.id, change(["b1"]));
    s.hub.close(anna.id);
    s.hub.close(ben.id);
    s.fire();
    expect(s.hub.session(file)).toBeUndefined();
    expect(s.hub.begin(file, { ...from, index: 2, member: ben.id, account: BEN.id }, 6)).toBe(true);
  });

  it("dasselbe, wenn sie auf der neuesten Version beruht, die jemand in der Sitzung davor gespeichert hat", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    store(file, 6, { baseVersion: 5, index: 1, key: anna.key, cuts: 0, member: anna.id, account: ANNA.id });
    s.hub.close(anna.id);
    const ben = await s.join(file, BEN);
    s.hub.message(ben.id, change(["b1"]));
    s.hub.close(ben.id);
    s.fire();
    expect(
      s.hub.begin(
        file,
        { baseVersion: 6, index: 1, key: ben.key, cuts: 0, member: ben.id, account: BEN.id },
        6,
      ),
    ).toBe(true);
  });

  it("verfällt die nächste Sitzung mit Ungespeichertem, bleibt eine Kopie aus der davor trotzdem draußen", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    const ben = await s.join(file, BEN);
    s.hub.message(ben.id, change(["b1"]));
    const from = { baseVersion: 5, index: 1, key: anna.key, cuts: 0 };
    store(file, 6, { ...from, member: ben.id, account: BEN.id });
    s.hub.close(ben.id);
    s.hub.close(anna.id);
    const carla = await s.join(file, CARLA);
    s.hub.message(carla.id, change(["c1"]));
    s.hub.close(carla.id);
    s.fire();
    expect(s.hub.begin(file, { ...from, member: anna.id, account: ANNA.id }, 6)).toBe(false);
  });

  it("kommt ein Speichern aus der noch offenen Sitzung an, kann sein Editor in sie zurück", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    const save: Save = {
      baseVersion: 5,
      index: 1,
      key: anna.key,
      cuts: 0,
      member: anna.id,
      account: ANNA.id,
    };
    store(file, 6, save);
    // Anna nimmt alles zurück (Protokoll leer, gekürzt); beim Hochladen ist ihre Verbindung kurz weg.
    s.hub.message(anna.id, { ...change([]), deleteIndex: 0 });
    expect(s.hub.session(file)).toMatchObject({ changes: [], cuts: 1 });
    s.hub.close(anna.id);
    store(file, 7, { ...save, index: 0, cuts: 1 });
    const back = await s.comeBack(file, ANNA, anna.id);
    expect(back.messages[0]).toMatchObject({ baseVersion: 5 });
    expect(last(back.messages, "auth")).toMatchObject({ result: 1 });
  });

  it("hat niemand die Datei offen, beginnt mit der Kopie keine Sitzung, die niemand beendet", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    const save: Save = {
      baseVersion: 5,
      index: 1,
      key: anna.key,
      cuts: 0,
      member: anna.id,
      account: ANNA.id,
    };
    store(file, 6, save);
    s.hub.close(anna.id);
    store(file, 7, save);
    expect(s.hub.session(file)).toBeUndefined();
  });
});
