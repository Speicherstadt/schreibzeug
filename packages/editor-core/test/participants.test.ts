import { describe, expect, it } from "vitest";
import { initialCoreState, reduceCore } from "../src/core-state";
import { type EngineUser, participantEvents, participantsOf } from "../src/participants";

/** Stands in for common/docscoapicommon.js asc_CUser. */
const user = (idOriginal: string, index: number, name: string, view = false): [string, EngineUser] => [
  `${idOriginal}${index}`,
  { asc_getIdOriginal: () => idOriginal, asc_getUserName: () => name, asc_getView: () => view },
];

const users = (...entries: Array<[string, EngineUser]>) => Object.fromEntries(entries);

/** One colour per person, as common/editorscommon.js getUserColorById keeps it by the original id. */
const colors: Record<string, string> = { anna: "#3f1f00", ben: "#00303f", cem: "#1f003f" };
const colorOf = (id: string) => colors[id] ?? "#000000";

describe("participantsOf", () => {
  it("lists everyone but oneself, with name, cursor colour and role", () => {
    const list = participantsOf(
      users(user("anna", 1, "Anna Berger"), user("ben", 2, "Ben Krämer"), user("cem", 3, "Cem Aydın", true)),
      "anna",
      colorOf,
    );
    expect(list).toEqual([
      { id: "ben", name: "Ben Krämer", color: "#00303f", viewer: false },
      { id: "cem", name: "Cem Aydın", color: "#1f003f", viewer: true },
    ]);
  });

  it("shows a person with two tabs once", () => {
    const list = participantsOf(
      users(user("anna", 1, "Anna Berger"), user("ben", 2, "Ben Krämer"), user("ben", 3, "Ben Krämer")),
      "anna",
      colorOf,
    );
    expect(list.map((person) => person.name)).toEqual(["Ben Krämer"]);
  });

  it("leaves out one's own other tabs", () => {
    const list = participantsOf(
      users(user("anna", 1, "Anna Berger"), user("anna", 2, "Anna Berger")),
      "anna",
      colorOf,
    );
    expect(list).toEqual([]);
  });

  it("counts someone as a viewer only if none of their connections may edit", () => {
    const list = participantsOf(
      users(user("ben", 2, "Ben Krämer", true), user("ben", 3, "Ben Krämer")),
      "anna",
      colorOf,
    );
    expect(list).toEqual([{ id: "ben", name: "Ben Krämer", color: "#00303f", viewer: false }]);
  });
});

describe("participantEvents", () => {
  it("knows who one is from the engine's auth and keeps oneself out of later changes", () => {
    const events = participantEvents(colorOf);
    const joined = events.asc_onAuthParticipantsChanged(
      users(user("anna", 1, "Anna Berger"), user("ben", 2, "Ben Krämer")),
      "anna1",
    );
    expect(joined).toEqual({
      type: "participants",
      value: [{ id: "ben", name: "Ben Krämer", color: "#00303f", viewer: false }],
    });
    // connectState: Ben left, Cem came to look (common/docscoapi.js _onConnectionStateChanged).
    const changed = events.asc_onParticipantsChanged(
      users(user("anna", 1, "Anna Berger"), user("cem", 4, "Cem Aydın", true)),
    );
    expect(changed).toEqual({
      type: "participants",
      value: [{ id: "cem", name: "Cem Aydın", color: "#1f003f", viewer: true }],
    });
  });
});

describe("the participants in the state", () => {
  it("start empty and follow the engine", () => {
    expect(initialCoreState.participants).toEqual([]);
    const value = [{ id: "ben", name: "Ben Krämer", color: "#00303f", viewer: false }];
    expect(reduceCore(initialCoreState, { type: "participants", value }).participants).toEqual(value);
  });
});
