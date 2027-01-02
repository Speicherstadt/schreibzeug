import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SAVE_LOCK_MS } from "../src/collab/save-lock";
import { ANNA, BEN, CARLA, change, type Journaled, last, startJournaled } from "./journal-harness";

/** Versionen, die nicht aus der Sitzung kommen: signiert, Text erkannt, wiederhergestellt, über die API (#743, #624). */

let s: Journaled;
beforeEach(async () => {
  s = await startJournaled();
});
afterEach(() => s.stop());

type Joined = Awaited<ReturnType<Journaled["join"]>>;
const saveOf = ({ id, key }: Joined, account: string, index: number, more = {}) => ({
  baseVersion: 5,
  index,
  key,
  cuts: 0,
  member: id,
  account,
  ...more,
});
type Save = ReturnType<typeof saveOf>;

const isNewest = (version: number) => s.setAccess(() => ({ version, role: "edit" }));
/** Speichert `save` aus der Sitzung als `version`; das ist danach die neueste. */
const store = (file: string, version: number, save: Save) => {
  expect(s.hub.begin(file, save, version - 1)).toBe(true);
  s.hub.stored(file, version, save);
  isNewest(version);
};
/** Speichert `version` ohne Sitzung, oder aus ihrem Dokument gemacht (`from`); false, wenn der Hub ablehnt. */
const replace = (file: string, version: number, from: Save | null = null) => {
  if (!s.hub.mayReplace(file, from, version - 1)) return false;
  s.hub.replaced(file, version, from);
  isNewest(version);
  return true;
};

/** Anna und Ben haben die Datei an Version 5 offen. */
const together = async () => {
  const file = s.addFile();
  const anna = await s.join(file, ANNA);
  const ben = await s.join(file, BEN);
  return { file, anna, ben };
};

describe("eine Version ohne Sitzung, während die Datei offen ist (#743)", () => {
  it("beendet die Sitzung: Alle bekommen die neue Version genannt, und die alte Kopie bleibt draußen", async () => {
    const { file, anna, ben } = await together();
    expect(replace(file, 6)).toBe(true);
    for (const { messages } of [anna, ben])
      expect(last(messages, "schreibzeug:session")).toMatchObject({ baseVersion: 6 });
    expect(s.hub.session(file)).toMatchObject({ baseVersion: 6, changes: [] });
    expect(s.hub.begin(file, saveOf(ben, BEN.id, 1), 6)).toBe(false);
    s.restart();
    expect(s.hub.begin(file, saveOf(ben, BEN.id, 1), 6)).toBe(false);
  });

  it("wartet, solange jemand, der bearbeiten darf, noch nicht gespeichert hat", async () => {
    const { file, ben } = await together();
    s.hub.message(ben.id, change(["b1"]));
    expect(replace(file, 6)).toBe(false);
    store(file, 6, saveOf(ben, BEN.id, 1));
    expect(replace(file, 7)).toBe(true);
  });

  it("geht vor, wenn nur noch Betrachter da sind, die das Ungespeicherte nicht speichern können", async () => {
    const { file, anna, ben } = await together();
    s.hub.message(ben.id, change(["b1"]));
    s.hub.close(anna.id);
    s.hub.close(ben.id);
    s.setAccess(() => ({ version: 5, role: "view" }));
    const carla = await s.open(file, CARLA);
    expect(replace(file, 6)).toBe(true);
    expect(last(carla.messages, "schreibzeug:session")).toMatchObject({ baseVersion: 6 });
  });
});

describe("eine Version, die aus dem Dokument der Sitzung entstand, etwa signiert (#743)", () => {
  it("zählt mit allem, was im Protokoll steht, auch wenn es noch nicht gespeichert war", async () => {
    const { file, anna, ben } = await together();
    s.hub.message(ben.id, change(["b1"]));
    expect(replace(file, 6, saveOf(anna, ANNA.id, 1))).toBe(true);
    // Ben erfährt zuerst, dass seine Änderung gespeichert ist: Sonst hielte sein Editor sie für verloren.
    const own = ben.messages.filter(({ type }) => String(type).startsWith("schreibzeug:")).slice(-2);
    expect(own).toMatchObject([
      { type: "schreibzeug:saved", index: 1 },
      { type: "schreibzeug:session", baseVersion: 6 },
    ]);
  });

  it("wird abgelehnt, wenn ihr eine Änderung fehlt, gespeichert oder nicht", async () => {
    const { file, anna, ben } = await together();
    s.hub.message(ben.id, change(["b1"]));
    expect(replace(file, 6, saveOf(anna, ANNA.id, 0))).toBe(false);
    store(file, 6, saveOf(ben, BEN.id, 1));
    expect(replace(file, 7, saveOf(anna, ANNA.id, 0))).toBe(false);
  });

  it("ebenso ohne Verbindung, wenn inzwischen jemand anderes gespeichert hat oder fertig ist", async () => {
    const { file, anna, ben } = await together();
    s.hub.close(anna.id);
    s.hub.message(ben.id, change(["b1"]));
    store(file, 6, saveOf(ben, BEN.id, 1));
    expect(replace(file, 7, saveOf(anna, ANNA.id, 0))).toBe(false);
    s.hub.close(ben.id);
    expect(replace(file, 7, saveOf(anna, ANNA.id, 0))).toBe(false);
  });

  it("zählt ohne Verbindung, wenn seither niemand etwas geändert hat", async () => {
    const { file, anna } = await together();
    s.hub.close(anna.id);
    expect(replace(file, 6, saveOf(anna, ANNA.id, 0))).toBe(true);
  });

  it("ebenso, wenn man allein war und die Sitzung schon zu Ende ist", async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.close(anna.id);
    expect(s.hub.session(file)).toBeUndefined();
    expect(replace(file, 6, saveOf(anna, ANNA.id, 0))).toBe(true);
  });

  it("wird abgelehnt, wenn sie noch hält, was jemand zurückgenommen hat", async () => {
    const { file, anna, ben } = await together();
    s.hub.message(anna.id, { type: "unLockDocument", unlock: true, deleteIndex: null, releaseLocks: false });
    s.hub.message(ben.id, change(["b1"]));
    s.hub.message(ben.id, { ...change(["b2"]), deleteIndex: 0 });
    expect(s.hub.session(file)).toMatchObject({ cuts: 1 });
    expect(s.hub.session(file)?.changes).toHaveLength(1);
    expect(replace(file, 6, saveOf(anna, ANNA.id, 1))).toBe(false);
  });
});

describe("eine alte Kopie nach einer Version ohne Sitzung (#624)", () => {
  it("bleibt draußen, wenn niemand mehr verbunden war, auch nach einem Neustart", async () => {
    const { file, anna, ben } = await together();
    s.hub.message(ben.id, change(["b1"]));
    s.hub.close(ben.id);
    s.hub.close(anna.id);
    expect(replace(file, 6)).toBe(true);
    expect(s.hub.session(file)).toBeUndefined();
    expect(s.hub.begin(file, saveOf(anna, ANNA.id, 1), 6)).toBe(false);
    s.restart();
    expect(s.hub.begin(file, saveOf(anna, ANNA.id, 1), 6)).toBe(false);
  });

  it("bleibt draußen, auch wenn ihre Sitzung schon verfallen war", async () => {
    const { file, anna, ben } = await together();
    s.hub.message(ben.id, change(["b1"]));
    s.hub.close(ben.id);
    s.hub.close(anna.id);
    s.fire();
    expect(replace(file, 6)).toBe(true);
    expect(s.hub.begin(file, saveOf(ben, BEN.id, 1), 6)).toBe(false);
  });
});

describe("eine Kopie aus einer Sitzung, die mit Ungespeichertem verfiel (#624)", () => {
  /** Ben ist getrennt, Anna speichert ihre erste Änderung, macht eine zweite und geht. */
  const annaLeft = async () => {
    const { file, anna, ben } = await together();
    s.hub.close(ben.id);
    s.hub.message(anna.id, change(["a1"]));
    store(file, 6, saveOf(anna, ANNA.id, 1));
    s.hub.message(anna.id, change(["a2"]));
    s.hub.close(anna.id);
    return { file, anna, ben };
  };

  it("bleibt draußen, wenn sie weniger hält als die gespeicherte Version", async () => {
    const { file, ben } = await annaLeft();
    expect(s.hub.begin(file, saveOf(ben, BEN.id, 0), 6)).toBe(false);
    s.fire();
    expect(s.hub.session(file)).toBeUndefined();
    expect(s.hub.begin(file, saveOf(ben, BEN.id, 0), 6)).toBe(false);
  });

  it("bleibt draußen, auch wenn nach dem Speichern etwas zurückgenommen wurde und die Sitzung noch wartet", async () => {
    const { file, anna, ben } = await together();
    s.hub.close(ben.id);
    s.hub.message(anna.id, change(["a1", "a2"]));
    store(file, 6, saveOf(anna, ANNA.id, 2));
    s.hub.message(anna.id, { ...change(["a3"]), deleteIndex: 1 });
    s.hub.close(anna.id);
    expect(s.hub.session(file)).toMatchObject({ savedIndex: -1, cuts: 1 });
    // Version 6 hält a1, Bens Kopie nicht.
    expect(s.hub.begin(file, saveOf(ben, BEN.id, 0), 6)).toBe(false);
  });

  it("zählt, wenn sie als einzige hält, was verfallen ist; danach nur noch die derselben Person", async () => {
    const { file, anna } = await annaLeft();
    const carla = await s.join(file, CARLA);
    s.hub.close(carla.id);
    s.fire();
    store(file, 7, saveOf(carla, CARLA.id, 2));
    // Beide Kopien halten Ungesendetes: Annas verdrängte, was nur Carlas hält.
    expect(s.hub.begin(file, saveOf(anna, ANNA.id, 2), 7)).toBe(false);
    expect(s.hub.begin(file, saveOf(carla, CARLA.id, 2), 7)).toBe(true);
  });

  it("bleibt draußen, wenn sie gleich viele Änderungen zählt, aber eine davon zurückgenommen ist", async () => {
    const { file, anna, ben } = await together();
    s.hub.message(anna.id, { type: "unLockDocument", unlock: true, deleteIndex: null, releaseLocks: false });
    s.hub.message(anna.id, change(["a1"]));
    s.hub.close(ben.id);
    s.hub.message(anna.id, { ...change(["a2"]), deleteIndex: 0 });
    store(file, 6, saveOf(anna, ANNA.id, 1, { cuts: 1 }));
    s.hub.message(anna.id, change(["a3"]));
    s.hub.close(anna.id);
    s.fire();
    expect(s.hub.begin(file, saveOf(ben, BEN.id, 1), 6)).toBe(false);
  });
});

describe("die einzige Kopie ihrer Änderungen zählt weiter", () => {
  it("wenn ihre Sitzung verfiel, bevor jemand speicherte", async () => {
    const { file, anna, ben } = await together();
    s.hub.message(ben.id, change(["b1"]));
    s.hub.close(ben.id);
    s.hub.close(anna.id);
    s.fire();
    expect(s.hub.begin(file, saveOf(ben, BEN.id, 1), 5)).toBe(true);
  });

  it("wenn der Server die Sitzung nach einem Neustart nicht mehr kennt", async () => {
    const { file, ben } = await together();
    const copy = saveOf(ben, BEN.id, 1);
    s.hub.forget(file);
    s.restart();
    expect(s.hub.begin(file, copy, 5)).toBe(true);
  });
});

describe("eine Kopie aus einer verfallenen Sitzung, wenn die nächste an derselben Version begann", () => {
  /** Annas Änderung verfiel ungespeichert, ihr Tab ist noch offen; Ben öffnet die Datei danach. */
  const expired = async () => {
    const file = s.addFile();
    const anna = await s.join(file, ANNA);
    s.hub.message(anna.id, change(["a1"]));
    s.hub.close(anna.id);
    s.fire();
    return { file, anna, ben: await s.join(file, BEN) };
  };

  it("verdrängt nicht, was jemand in ihr gespeichert hat, und signiert auch nicht, was noch ungespeichert ist", async () => {
    const { file, anna, ben } = await expired();
    s.hub.message(ben.id, change(["b1"]));
    expect(replace(file, 6, saveOf(anna, ANNA.id, 1))).toBe(false);
    store(file, 6, saveOf(ben, BEN.id, 1));
    expect(replace(file, 7, saveOf(anna, ANNA.id, 1))).toBe(false);
    expect(s.hub.begin(file, saveOf(anna, ANNA.id, 1), 6)).toBe(false);
  });

  it("zählt, wenn in ihr noch niemand etwas geändert hat; wer sie offen hat, bekommt die neue Version", async () => {
    const { file, anna, ben } = await expired();
    store(file, 6, saveOf(anna, ANNA.id, 1));
    expect(last(ben.messages, "schreibzeug:session")).toMatchObject({ baseVersion: 6 });
    // Bens Kopie lässt a1 aus: Weder gespeichert noch signiert darf sie es verdrängen.
    expect(s.hub.begin(file, saveOf(ben, BEN.id, 1), 6)).toBe(false);
    expect(replace(file, 7, saveOf(ben, BEN.id, 0))).toBe(false);
  });
});

it("eine abgelehnte Kopie bleibt auch draußen, wenn die Sitzung verfallen ist", async () => {
  const { file, anna, ben } = await together();
  s.hub.message(ben.id, { type: "isSaveLock", syncChangesIndex: 0 });
  s.advance(SAVE_LOCK_MS + 1);
  s.hub.message(anna.id, { type: "isSaveLock", syncChangesIndex: 0 });
  s.hub.message(anna.id, change(["a1"]));
  s.hub.message(ben.id, change(["b1"])); // Zu spät: a1 zählt Ben mit, seine Kopie hat es aber nicht.
  s.hub.close(ben.id);
  store(file, 6, saveOf(anna, ANNA.id, 1));
  s.hub.message(anna.id, change(["a2"]));
  s.hub.close(anna.id);
  expect(s.hub.begin(file, saveOf(ben, BEN.id, 1), 6)).toBe(false);
  s.fire();
  expect(s.hub.begin(file, saveOf(ben, BEN.id, 1), 6)).toBe(false);
});

it("solange so eine Version geschrieben wird, kommt kein Speichern dazwischen; scheitert sie, geht es weiter", async () => {
  const { file, ben } = await together();
  expect(s.hub.mayReplace(file, null, 5)).toBe(true);
  expect(s.hub.begin(file, saveOf(ben, BEN.id, 0), 5)).toBe(false);
  expect(s.hub.mayReplace(file, null, 5)).toBe(false);
  s.hub.replaced(file, null, null);
  expect(s.hub.begin(file, saveOf(ben, BEN.id, 0), 5)).toBe(true);
});

it("eine signierte Fassung kommt nicht über eine neuere Version, wenn der Server ihre Sitzung nicht mehr kennt", async () => {
  const { file, anna } = await together();
  s.hub.forget(file);
  s.restart();
  expect(s.hub.mayReplace(file, saveOf(anna, ANNA.id, 1), 9)).toBe(false);
  expect(s.hub.mayReplace(file, saveOf(anna, ANNA.id, 1), 5)).toBe(true);
});
