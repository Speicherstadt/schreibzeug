/**
 * Who else has the file open, for the editor's head.
 *
 * The engine keeps the participants the relay announces (`auth` and `connectState`, common/docscoapi.js
 * _onAuthParticipantsChanged and _onConnectionStateChanged) as asc_CUser objects by connection, and
 * tells its UI with asc_onAuthParticipantsChanged (with one's own id) and asc_onParticipantsChanged
 * (common/apiBase.js). web-apps keeps them from both events (common/mobile/lib/controller/
 * collaboration/Collaboration.jsx `onChangeEditUsers`) and counts a person once per original id
 * (common/mobile/lib/store/users.js `editUsers`); it lists only editors and oneself first, while
 * here viewers are listed too and oneself is not (issue #151).
 */

/** common/docscoapicommon.js asc_CUser, as far as the list goes. */
export type EngineUser = {
  /** The account; the same for every tab of a person. */
  asc_getIdOriginal(): string;
  asc_getUserName(): string;
  /** True for someone who may only look (the relay's `view`). */
  asc_getView(): boolean;
};

/** The engine's participants by connection id (docscoapi.js `_participants`). */
export type EngineUsers = Record<string, EngineUser>;

/** One other person in the file. */
export type Participant = {
  id: string;
  /** As the relay announced it, the same name as over their cursor (cursor-labels.ts). */
  name: string;
  /** Their cursor's colour as #rrggbb. */
  color: string;
  viewer: boolean;
};

export type ParticipantsEvent = { type: "participants"; value: Participant[] };

/**
 * Everyone but oneself, once per account, in the order they came: two tabs of a person are one
 * person, who may edit if one of their connections may.
 */
export const participantsOf = (
  users: EngineUsers,
  self: string | undefined,
  colorOf: (id: string) => string,
): Participant[] => {
  const people = new Map<string, Participant>();
  for (const user of Object.values(users)) {
    const id = user.asc_getIdOriginal();
    if (id === self) continue;
    const viewer = user.asc_getView() && (people.get(id)?.viewer ?? true);
    people.set(id, { id, name: user.asc_getUserName(), color: colorOf(id), viewer });
  }
  return [...people.values()];
};

/**
 * The engine's participant events as state. Only the first names oneself, by connection id
 * (docscoapi.js `_userId`); the account behind it is kept for the changes that follow.
 */
export const participantEvents = (colorOf: (id: string) => string) => {
  let self: string | undefined;
  return {
    asc_onAuthParticipantsChanged: (users: EngineUsers, userId: string): ParticipantsEvent => {
      self = users[userId]?.asc_getIdOriginal();
      return { type: "participants", value: participantsOf(users, self, colorOf) };
    },
    asc_onParticipantsChanged: (users: EngineUsers): ParticipantsEvent => ({
      type: "participants",
      value: participantsOf(users, self, colorOf),
    }),
  };
};
