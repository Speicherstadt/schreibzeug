/**
 * Was der Hub über das Ende und den Beginn einer Sitzung entscheidet, mit dem Journal (journal.ts),
 * damit eine Sitzung einen Neustart des Servers übersteht: welche Schritte er annimmt, wie eine
 * Sitzung endet und weitergeht, und was er beim Start aus dem Journal wieder aufnimmt.
 */
import type { SessionSave } from "@schreibzeug/files-api";
import type { Journal, Loaded } from "./journal";
import { asHeld, createSession, hasUnsavedChanges, type Issued, type Session } from "./session";

/** How many session ids of an ended session stay valid for a restore: the latest ones (`firstAndLast`). */
const ENDED_IDS_KEPT = 50;

/**
 * Ob der Hub einen Schritt annehmen darf. Erst mitschreiben, dann annehmen: Eine Änderung am
 * Protokoll, die nicht in der Datenbank steht, bekommt niemand (journal.ts); was das Protokoll nicht
 * ändert, nimmt er auch an, wenn das Schreiben scheitert.
 */
export const accepts = (journal: Journal, before: Session, after: Session, storedVersion: number): boolean =>
  journal.record(before, after, storedVersion) || after.changes === before.changes;

/**
 * Von jeder Engine die erste und die letzte Kennung: Mit der ersten kommt sie nach jedem Abriss zurück (sdkjs
 * common/docscoapi.js `_onAuth` setzt `_id` nur einmal), die letzte nennt ihr Editor beim Speichern.
 */
const firstAndLast = (ids: readonly Issued[]): Issued[] =>
  ids.filter(({ indexUser }, at) => {
    const isSame = (other: Issued) => other.indexUser === indexUser;
    return ids.findIndex(isSame) === at || ids.findLastIndex(isSame) === at;
  });

/** Die letzte Sitzung einer Datei, die mit ganz gespeichertem Protokoll endete (hub.ts `ended`). */
export type Ended = Pick<Session, "baseVersion" | "key" | "cuts" | "struck"> & {
  ids: Issued[];
  version: number;
};

/**
 * Wie eine Sitzung mit ganz gespeichertem Protokoll endet: mit den Kennungen, deren Kopie die
 * gespeicherte `version` ist: Das hat nur, wer nach der letzten Änderung am Protokoll ging (`left`), mit jeder
 * Kennung, die er bis dahin hatte. Ist es leer, kann es gekürzt sein, und wer vorher ging, hält das
 * Zurückgenommene. Eine abgelehnte Kopie ist es nie (save-lock.ts `refused`). Wer nur ansah und beim Streichen
 * schon keine Leitung mehr hatte, zählt hier noch mit: Ihn hält `struck` auf, das die nächste Sitzung erbt, solange
 * der Server läuft. Nur bei leerem Protokoll: Sonst beginnt sie an einer neuen Version, und der Kanal seines
 * Editors endet, bevor der sich wieder anmeldet (editor-core collab.ts `restarted`).
 */
export const endedOf = (session: Session, left: readonly string[], version: number): Ended => {
  const { refused } = session.saveLock;
  const stayed = new Set(
    session.issued.filter(({ sessionId }) => left.includes(sessionId)).map(({ indexUser }) => indexUser),
  );
  const whole = session.issued.filter(
    ({ account, indexUser }) => !(`${account}${indexUser}` in refused) && stayed.has(indexUser),
  );
  const { baseVersion, key, cuts } = session;
  const struck = session.changes.length === 0 ? (session.struck ?? []) : [];
  return { ids: firstAndLast(whole).slice(-ENDED_IDS_KEPT), version, baseVersion, key, cuts, struck };
};

/** Was der Hub über seine Sitzungen weiß und ein Neustart aus dem Journal füllt (`restoreLoaded`). */
export type HubState = {
  sessions: Map<string, Session>;
  storedAt: Map<string, number>;
  leftSinceChange: Map<string, string[]>;
  ended: Map<string, Ended>;
  generations: Map<string, number>;
  awaiting: Set<string>;
};

/**
 * Nach einem Neustart: Was offen war, kommt zurück, als wären alle gerade gegangen; gibt die Dateien
 * der offenen Sitzungen zurück, die nun auf ihre Editoren warten (hub.ts `settle`). Nur eine ganz
 * gespeicherte, deren Basisversion ausgedünnt ist, wartet nicht: Wer die Datei öffnet, lädt diese
 * Version (docs/internals/collaboration-saving.md) und bekäme so lange 404.
 */
export const restoreLoaded = (
  loaded: Loaded,
  state: HubState,
  hasVersion: (fileId: string, version: number) => boolean,
): string[] => {
  for (const { fileId, ...last } of loaded.ended) state.ended.set(fileId, last);
  for (const { session, storedAt, whole } of loaded.open) {
    const before = new Set(session.issued.map(({ sessionId }) => sessionId));
    state.sessions.set(session.fileId, hasUnsavedChanges(session) ? session : { ...session, before });
    state.storedAt.set(session.fileId, storedAt);
    state.leftSinceChange.set(session.fileId, whole);
    state.generations.set(session.fileId, 1);
    if (hasVersion(session.fileId, session.baseVersion)) state.awaiting.add(session.fileId);
  }
  return loaded.open.map(({ session }) => session.fileId);
};

/**
 * A new session at `version`, with `key` unless it continues the last one: one at the version the
 * last session stored is where that one's editors restore into, so it takes over their ids, the key
 * they save with, the count of cuts, which tells a copy from before one that is still under way, and what was cut.
 */
const sessionAfter = (fileId: string, version: number, last: Ended | undefined, key: string): Session => {
  const continued = last?.version === version ? last : undefined;
  const issued = continued?.ids ?? [];
  // A restore hands back the index an inherited id had; new joiners must start past all of them.
  const nextIndexUser = Math.max(1, ...issued.map(({ indexUser }) => indexUser + 1));
  const session = createSession(fileId, version, continued?.key ?? key);
  return { ...session, cuts: continued?.cuts ?? 0, struck: continued?.struck ?? [], issued, nextIndexUser };
};

/** Beginnt eine Sitzung (`sessionAfter`) und schreibt sie mit; was zur Datei im Journal stand, geht. */
export const startAfter = (
  journal: Journal,
  fileId: string,
  version: number,
  last: Ended | undefined,
): Session => {
  const session = sessionAfter(fileId, version, last, crypto.randomUUID());
  journal.start(session, version);
  return session;
};

/**
 * Whether a save comes from this session: by its version and its key, or by its version alone from
 * an editor loaded before sessions had a key (files-api SessionSave).
 */
export const isFrom = (session: { baseVersion: number; key: string } | undefined, save: SessionSave) =>
  session?.baseVersion === save.baseVersion && (save.key === undefined || save.key === session.key);

/**
 * Der Index, den die Sitzung mit einer Kennung ausgab: Wer nach einer Unterbrechung zurückkommt, behält
 * ihn unter neuer Kennung (session.ts `restore`). Ein Speichern nennt noch die alte, wenn die
 * Verbindung während des Umwandelns und Hochladens kurz weg war.
 */
const indexOf = ({ issued }: Session, member: string): number | undefined =>
  issued.find(({ sessionId }) => sessionId === member)?.indexUser;

/**
 * Ob der Editor eines Speicherns nicht mehr teilnimmt und seiner Kopie eine Änderung fehlt: Was die
 * anderen seither geschrieben haben, verdrängte sie, und er selbst holt es nicht mehr nach. Ist niemand
 * mehr da, der bearbeiten darf, zählt nur, was schon eine Version hält: Mit dem Rest wartet die Sitzung,
 * und kommt niemand, ist die Kopie die einzige, die bleibt. Der Index aus einer Sitzung mit einem
 * anderen Schlüssel sagt über dieses Protokoll nichts. Kennt die Sitzung mit demselben Schlüssel die Kennung
 * nicht, setzt sie eine fort, an deren Ende die Kopie nicht mehr passte (`endedOf`): Sie hält Zurückgenommenes.
 */
const isLeftBehind = (session: Session, { member, index, key, cuts }: SessionSave): boolean => {
  const { participants, changes, savedIndex } = session;
  if (member === undefined || (key !== undefined && key !== session.key)) return false;
  const indexUser = indexOf(session, member);
  if (indexUser === undefined && key !== undefined) return true;
  if (participants.some((participant) => participant.indexUser === indexUser)) return false;
  const needed = participants.some(({ view }) => !view) ? changes.length : savedIndex;
  // Seit der Kopie ist das Protokoll gekürzt (saved-log.ts `cuts`): Ihre Länge sagt nicht, was ihr fehlt. Auch eine
  // Version, die Gestrichenes hält (`savedIndex` -1), hält etwas.
  return cuts !== undefined && cuts !== session.cuts ? needed !== 0 : index < needed;
};

/** Ob der Editor eines Speicherns seit dem Neustart in die Sitzung (zurück)gekommen ist. */
const joinedSince = (session: Session, member: string | undefined): boolean => {
  const { before, issued } = session;
  if (before === undefined) return true;
  const index = member === undefined ? undefined : indexOf(session, member);
  return issued.some(({ sessionId, indexUser }) => indexUser === index && !before.has(sessionId));
};

/**
 * Ob die Kopie eines Speicherns sicher alt ist: Eine Sitzung an einer anderen Version ist offen, oder
 * die letzte (`last`) endete mit gespeichertem Protokoll, an derselben Version oder an einer neueren.
 * Ohne beides (die Sitzung endete vor mehr als einer Stunde und der Server startete neu, oder die lokale
 * App ohne Journal startete neu) kann die Kopie des Editors die einzige seiner Änderungen sein.
 *
 * Alt ist sie auch, wenn die Sitzung beim Neustart ganz gespeichert war und ihr Editor seither nicht
 * wieder beigetreten ist (`joinedSince`): Sie kann Text halten, der nie gesendet wurde und den das
 * nächste Speichern der anderen überschriebe. Ein Editor von vor `SessionSave.member` sagt nicht, ob er
 * zurück ist, und muss neu geladen werden, wie bisher, wenn beim Neustart alles gespeichert war.
 *
 * Ebenso die eines Editors, der nicht mehr teilnimmt und dem eine Änderung fehlt (`isLeftBehind`).
 *
 * Ebenso, wenn die offene Sitzung ganz gespeichert ist und nach einem Neustart noch auf ihre
 * Editoren wartet (`awaiting`): Der Kopie kann eine Änderung fehlen, oder sie hält Ungesendetes, das
 * nicht im Protokoll steht. Sobald jemand teilnimmt, der bearbeiten darf, zählt ihr Index wie sonst,
 * außer die Sitzung war schon beim Neustart ganz gespeichert (`joinedSince`).
 * Nimmt niemand sonst teil, der bearbeiten darf, ist aus einer ganz gespeicherten Sitzung auch eine
 * Kopie alt, der eine Änderung fehlt: Niemand speicherte das ganze Protokoll danach noch einmal.
 */
export const isOld = (
  open: Session | undefined,
  last: Ended | undefined,
  awaiting: boolean,
  save: SessionSave,
): boolean => {
  if (!open) return last !== undefined && last.baseVersion >= save.baseVersion;
  if (open.baseVersion !== save.baseVersion) return true;
  const held = asHeld(open, save);
  if (!joinedSince(open, save.member) || isLeftBehind(open, held)) return true;
  if (hasUnsavedChanges(open)) return false;
  const edited = open.participants.some(({ view }) => !view);
  return awaiting || (!edited && held.index < open.changes.length);
};
