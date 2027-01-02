import { describe, expect, it } from "vitest";
import {
  AUTOSAVE_DELAY,
  autosaveDelay,
  holdsUnsent,
  initialProgress,
  isAhead,
  isOwnAhead,
  ownSaveStored,
  readProgress,
  type SessionProgress,
} from "../src/session-progress";

const read = (messages: object[], start: SessionProgress = initialProgress) =>
  messages.reduce<SessionProgress>(
    (progress, message) => readProgress(progress, JSON.stringify(message)),
    start,
  );

describe("readProgress", () => {
  it("counts the log a newcomer gets, others' changes and its own placed changes", () => {
    expect(read([{ type: "authChanges", changes: [1, 2] }])).toEqual({
      seen: 2,
      saved: 0,
      cuts: 0,
      lastAuthor: null,
    });
    expect(read([{ type: "saveChanges", changes: [], syncChangesIndex: 5 }])).toMatchObject({
      seen: 5,
      lastAuthor: "other",
    });
    expect(read([{ type: "unSaveLock", index: 4, syncChangesIndex: 6 }])).toMatchObject({
      seen: 6,
      lastAuthor: "me",
    });
  });

  it("follows the relay's saved index, also back: the newest version may hold less", () => {
    expect(
      read([
        { type: "schreibzeug:saved", index: 4 },
        { type: "schreibzeug:saved", index: 2 },
      ]).saved,
    ).toBe(2);
  });

  it("knows the id it last joined with: a refused restore gives none", () => {
    const joined = read([{ type: "auth", result: 1, sessionId: "id-1" }]);
    expect(joined.member).toBe("id-1");
    const refused = [
      { type: "error", code: 4004 },
      { type: "auth", result: 0 },
    ];
    expect(read(refused, joined)).toEqual({ ...joined, sentAway: true });
    expect(read([{ type: "auth", result: 1, sessionId: "id-2" }], joined).member).toBe("id-2");
  });

  it("weiß auch nach einem Neustart des Servers noch von Ungesendetem in der neuesten Version", () => {
    // Das Relay zählt die Kürzungen dann wieder ab 0, das Protokoll ist dasselbe (docs/internals/collaboration-saving.md).
    const at = { seen: 3, cuts: 2 };
    const progress = { ...initialProgress, ...at, saved: 3, unsentAt: at };
    const back = read([{ type: "schreibzeug:saved", index: 3, length: 3, cuts: 0 }], progress);
    expect(back.cuts).toBe(0);
    expect(holdsUnsent(back)).toBe(true);
    // Eine Kürzung zählt hoch: Dann hat sich das Protokoll bewegt.
    const cut = read([{ type: "schreibzeug:saved", index: -1, length: 2, cuts: 3 }], progress);
    expect(holdsUnsent(cut)).toBe(false);
  });

  it("leaves the progress as it is for other messages and broken text", () => {
    expect(readProgress(initialProgress, '{"type":"cursor"}')).toBe(initialProgress);
    expect(readProgress(initialProgress, "{")).toBe(initialProgress);
    expect(readProgress(initialProgress, "null")).toBe(initialProgress);
    expect(read([{ type: "unSaveLock", syncChangesIndex: -1 }])).toBe(initialProgress);
  });

  it("keeps the last saved index when a saved message does not fit, and ignores fields it does not know", () => {
    const start = read([{ type: "schreibzeug:saved", index: 4, version: 7 }]);
    expect(start.saved).toBe(4);
    for (const index of [undefined, "5", -2, 1.5]) {
      expect(read([{ type: "schreibzeug:saved", index }], start)).toBe(start);
    }
  });
});

/*
 * Rückgängig streicht schon gesendete Änderungen aus dem Protokoll. Die Nachrichten sind die des
 * Relays, mitgelesen beim Tippen, Speichern und Rückgängig (#303); `schreibzeug:saved` mit `index: -1`
 * heißt: Die neueste Version enthält Gestrichenes (docs/internals/collaboration-saving.md, „Undo after a save“).
 */
describe("a log that gets shorter", () => {
  const typedAndSaved = read([
    { type: "unSaveLock", index: 0, syncChangesIndex: 4 },
    { type: "schreibzeug:saved", index: 4 },
  ]);

  it("has the undo to save once, and nothing after that", () => {
    expect(isAhead(typedAndSaved)).toBe(false);
    const undone = read(
      [
        { type: "unSaveLock", index: -1, syncChangesIndex: 0 },
        { type: "schreibzeug:saved", index: -1, length: 0, cuts: 1 },
      ],
      typedAndSaved,
    );
    expect(undone).toEqual({ seen: 0, saved: -1, cuts: 1, ownUpTo: 0, lastAuthor: "me" });
    expect(autosaveDelay(undone, false)).toBe(AUTOSAVE_DELAY.author);
    const stored = read([{ type: "schreibzeug:saved", index: 0, length: 0, cuts: 1 }], undone);
    expect(autosaveDelay(stored, false)).toBeNull();
  });

  it("has something to save when as many changes follow the undo: the length stays the same", () => {
    const retyped = read(
      [
        { type: "unSaveLock", index: -1, syncChangesIndex: 4 },
        { type: "schreibzeug:saved", index: -1, length: 4, cuts: 1 },
      ],
      typedAndSaved,
    );
    expect(isAhead(retyped)).toBe(true);
    expect(isAhead(read([{ type: "schreibzeug:saved", index: 4, length: 4, cuts: 1 }], retyped))).toBe(false);
  });

  it("takes the length from the relay when the engine's own message got lost with the connection", () => {
    const back = read([{ type: "schreibzeug:saved", index: -1, length: 0, cuts: 1 }], typedAndSaved);
    expect(back.seen).toBe(0);
    expect(isAhead(read([{ type: "schreibzeug:saved", index: 0, length: 0, cuts: 1 }], back))).toBe(false);
  });

  it("keeps what it knows of the log when the relay names only the index, outside the session", () => {
    const start = read([{ type: "schreibzeug:saved", index: 2, length: 4, cuts: 1 }], typedAndSaved);
    expect(read([{ type: "schreibzeug:saved", index: 5 }], start)).toMatchObject({ seen: 4, cuts: 1 });
  });

  it("leaves saving an undo to its author when it reaches someone who just joined", () => {
    // Ben bekommt das ganze Protokoll, gleich danach streicht Annas Engine (unLockDocument, common/apiBase.js
    // _unlockDocument). Seine Kopie enthält das Gestrichene noch: Speicherte er so früh wie Anna, käme es
    // zurück, sobald seine Version nach ihrer landet.
    const joined = read([
      { type: "authChanges", changes: [1, 2, 3, 4] },
      { type: "schreibzeug:saved", index: 4, length: 4, cuts: 0 },
    ]);
    const cut = read([{ type: "schreibzeug:saved", index: -1, length: 0, cuts: 1 }], joined);
    expect(autosaveDelay(cut, false)).toBe(AUTOSAVE_DELAY.fallback);
  });

  it("follows a shorter log also for others and for a whole log sent anew", () => {
    const { seen } = typedAndSaved;
    expect(seen).toBe(4);
    expect(read([{ type: "saveChanges", changes: [], syncChangesIndex: 1 }], typedAndSaved).seen).toBe(1);
    expect(read([{ type: "authChanges", changes: [1] }], typedAndSaved).seen).toBe(1);
  });
});

/*
 * Nach einem abgelehnten Wiederverbinden (4004) wendet die Engine nichts mehr an, die Verbindung bleibt
 * aber offen (sdkjs common/docscoapi.js `_onDrop`: `disconnect()` ohne Code trennt den Socket nicht),
 * und das Relay schickt ihr weiter, was es allen sagt. Mitgelesen: Ben tippt, sein Netz fällt kurz
 * aus, Anna tippt weiter.
 */
describe("a copy the relay has sent away", () => {
  const typed = read([{ type: "unSaveLock", index: 0, syncChangesIndex: 6 }]);
  const refused = { type: "error", description: "Restore error. Document modified.", code: 4004 };

  it("never says it holds what others changed meanwhile", () => {
    const sentAway = read([refused, { type: "schreibzeug:saved", index: 6, length: 13, cuts: 1 }], typed);
    expect(sentAway).toMatchObject({ seen: 6, cuts: 0 });
    const heard = read([{ type: "saveChanges", changes: [], syncChangesIndex: 13 }], sentAway);
    expect(heard).toMatchObject({ seen: 6, cuts: 0 });
  });

  it("saves what no version holds yet, and nothing after that", () => {
    const sentAway = read([refused], typed);
    expect(autosaveDelay(sentAway, false)).toBe(AUTOSAVE_DELAY.author);
    const stored = read([{ type: "schreibzeug:saved", index: 6, length: 13, cuts: 0 }], sentAway);
    expect(autosaveDelay(stored, false)).toBeNull();
    const cut = read([{ type: "schreibzeug:saved", index: -1, length: 12, cuts: 1 }], stored);
    expect(autosaveDelay(cut, false)).toBeNull();
  });

  it("does not count what is saved in another session at the same version, only its own save", () => {
    const inSession = (key: string, start: SessionProgress) =>
      readProgress(
        start,
        JSON.stringify({ type: "schreibzeug:session", baseVersion: 1, key }),
        false,
        "opened with",
      );
    const saved = { type: "schreibzeug:saved", index: 13, length: 13, cuts: 0 };
    // Nach einem Abriss ist es meist dieselbe: Was dort gespeichert ist, zählt weiter.
    expect(isAhead(read([refused, saved], inSession("opened with", typed)))).toBe(false);
    // Die eigene verfiel ungespeichert, ihre Änderungen stehen nur noch hier.
    const other = read([saved, refused, saved], inSession("another", typed));
    expect(isOwnAhead({ ...other, ownUpTo: 6 })).toBe(true);
    expect(isAhead(ownSaveStored(other, { seen: 6 }))).toBe(false);
  });
});

/*
 * Eine Kopie enthält schon, was die Engine erst eine Sekunde nach der letzten Taste sendet. Das Relay
 * zählt für die Version nur, was es bis dahin hatte: hier nichts, obwohl der Text darin steht.
 */
describe("a version with changes that were sent only after it", () => {
  const storedUnsent = ownSaveStored(read([{ type: "schreibzeug:saved", index: 0, length: 0, cuts: 0 }]), {
    seen: 0,
    unsentAt: { seen: 0, cuts: 0 },
  });
  const sent = read([{ type: "unSaveLock", index: 0, syncChangesIndex: 4 }], storedUnsent);
  const undone = read(
    [
      { type: "unSaveLock", index: -1, syncChangesIndex: 0 },
      { type: "schreibzeug:saved", index: 0, length: 0, cuts: 1 },
    ],
    sent,
  );

  it("is out of date once an undo has cut them again, though the count fits", () => {
    expect(isAhead(sent)).toBe(true);
    expect(isAhead(undone)).toBe(true);
    expect(autosaveDelay(undone, false)).toBe(AUTOSAVE_DELAY.author);
  });

  it("stays to be saved when the server restarts meanwhile and counts the cuts from 0 again", () => {
    const { seen, saved } = undone;
    const restarted = read([{ type: "schreibzeug:saved", index: saved, length: seen, cuts: 0 }], undone);
    expect(isAhead(restarted)).toBe(true);
    expect(isAhead(ownSaveStored(restarted, { seen: 0 }))).toBe(false);
  });

  it("is not out of date when the log was cut elsewhere", () => {
    const longer = read([{ type: "schreibzeug:saved", index: 5, length: 5, cuts: 1 }], storedUnsent);
    expect(isAhead(longer)).toBe(false);
  });

  it("is replaced by the next save from here, and nothing is left to do", () => {
    const again = ownSaveStored(undone, { seen: 0 });
    expect(isAhead(again)).toBe(false);
  });
});

describe("autosaveDelay", () => {
  const ahead = (lastAuthor: SessionProgress["lastAuthor"]) => ({
    ...initialProgress,
    seen: 3,
    saved: 1,
    lastAuthor,
  });

  it("has nothing to save when the stored version holds everything and nothing is pending", () => {
    const stored: SessionProgress = { ...initialProgress, seen: 2, saved: 2, lastAuthor: "me" };
    expect(isAhead(stored)).toBe(false);
    expect(autosaveDelay(stored, false)).toBeNull();
  });

  it("lets the author of the newest change save first and the others later", () => {
    expect(autosaveDelay(ahead("me"), false)).toBe(AUTOSAVE_DELAY.author);
    expect(autosaveDelay(ahead("other"), false)).toBe(AUTOSAVE_DELAY.fallback);
    expect(autosaveDelay(ahead(null), false)).toBe(AUTOSAVE_DELAY.author);
  });

  it("saves own changes the engine has not handed over yet, also when editing alone", () => {
    expect(autosaveDelay(initialProgress, true)).toBe(AUTOSAVE_DELAY.author);
  });
});

describe("isOwnAhead", () => {
  const saved = { type: "schreibzeug:saved", index: 2 };
  const own = { type: "unSaveLock", index: 2, syncChangesIndex: 3 };
  const others = { type: "saveChanges", changes: [], syncChangesIndex: 5 };

  it("is about this person's changes, also with later ones by others, not about others' alone", () => {
    expect(isOwnAhead(read([saved, others]))).toBe(false);
    expect(isOwnAhead(read([saved, own, others]))).toBe(true);
    expect(isOwnAhead(read([saved, own, { type: "schreibzeug:saved", index: 3 }, others]))).toBe(false);
  });

  it("counts an own undo of what the newest version holds", () => {
    const undone = { type: "unSaveLock", index: -1, syncChangesIndex: 0 };
    const relay = { type: "schreibzeug:saved", index: -1, length: 0, cuts: 1 };
    expect(isOwnAhead(read([saved, undone, relay]))).toBe(true);
  });
});
