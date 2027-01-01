/**
 * Wer die Datei sonst noch offen hat, für den Kopf des Editors (#151).
 *
 * Die Engine führt die Teilnehmenden, die das Relay mit `auth` und `connectState` nennt, als asc_CUser je Verbindung
 * (common/docscoapi.js `_participants`) und sagt sie ihrer Oberfläche mit asc_onAuthParticipantsChanged und
 * asc_onParticipantsChanged (common/apiBase.js). web-apps hört auf beide (common/mobile/lib/controller/collaboration/
 * Collaboration.jsx `onChangeEditUsers`), erkennt sich selbst an der Konto-ID und zählt jedes Konto einmal
 * (common/mobile/lib/store/users.js `setCurrentUser`, `editUsers`). Anders als dort stehen hier auch Betrachter,
 * aber nicht man selbst.
 */

/** common/docscoapicommon.js asc_CUser, so weit die Liste ihn braucht. */
export type EngineUser = {
  /** Das Konto, in jedem Tab der Person gleich. */
  asc_getIdOriginal(): string;
  asc_getUserName(): string;
  /** Darf nur ansehen (`view` des Relays). */
  asc_getView(): boolean;
};

export type EngineUsers = Record<string, EngineUser>;

export type Participant = {
  /** Die Konto-ID. */
  id: string;
  /** Wie auf dem Schild am Cursor (cursor-labels.ts); leer, wenn die Engine keinen kennt. */
  name: string;
  /** Die Farbe des Cursors als #rrggbb. */
  color: string;
  viewer: boolean;
};

export type ParticipantsEvent = { type: "participants"; value: Participant[] };

/** Alle außer dem eigenen Konto, je Konto einmal. Betrachter ist, wer mit keiner Verbindung bearbeiten darf. */
export const participantsOf = (
  users: EngineUsers,
  self: string,
  colorOf: (id: string) => string,
): Participant[] => {
  const others = Object.values(users).filter((user) => user.asc_getIdOriginal() !== self);
  const accounts = [...new Set(others.map((user) => user.asc_getIdOriginal()))];
  return accounts.map((id) => {
    const connections = others.filter((user) => user.asc_getIdOriginal() === id);
    return {
      id,
      name: connections[0]?.asc_getUserName() ?? "",
      color: colorOf(id),
      viewer: connections.every((user) => user.asc_getView()),
    };
  });
};

export const participantEvents = (self: string, colorOf: (id: string) => string) => {
  const toEvent = (users: EngineUsers): ParticipantsEvent => ({
    type: "participants",
    value: participantsOf(users, self, colorOf),
  });
  return { asc_onAuthParticipantsChanged: toEvent, asc_onParticipantsChanged: toEvent };
};
