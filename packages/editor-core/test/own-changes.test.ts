import { describe, expect, it } from "vitest";
import { forgetCutChanges, type SharedHistory } from "../src/own-changes";

/** Der gemeinsame Verlauf der Engine (sdkjs common/collaborativeHistory.js), soweit er Änderungen aufnimmt. */
const start = (before: string[] = []) => {
  const history: SharedHistory = {
    Changes: [...before],
    OwnRanges: [],
    SyncIndex: -1,
    AddOwnChanges: (changes, deleteIndex) => {
      if (deleteIndex !== null) history.Changes.length = history.SyncIndex + deleteIndex;
      else history.SyncIndex = history.Changes.length;
      if (changes.length === 0) return;
      history.OwnRanges.push({ Position: history.Changes.length, Length: changes.length });
      history.Changes = history.Changes.concat(changes);
    },
  };
  const sent: unknown[][] = [];
  const api = { CoAuthoringApi: { unLockDocument: (...message: unknown[]) => void sent.push(message) } };
  // Zwei gesendete Schritte, der zweite zurückgenommen; so weit räumt cell/model/History.js auf.
  const steps = {
    SavedIndex: 1 as number | null,
    RemovePointsByDeleteIndex: () => {
      steps.SavedIndex = 0;
    },
  };
  forgetCutChanges(api, { CoHistory: history }, steps);
  const own = () =>
    history.OwnRanges.map(({ Position, Length }) =>
      history.Changes.slice(Position, Position + Length).join(""),
    );
  return { history, relay: api.CoAuthoringApi, sent, own, steps };
};

describe("forgetCutChanges", () => {
  it("does not take the place of a change that was undone for one's own", () => {
    const { history, own } = start(["x"]);
    history.AddOwnChanges(["a", "b"], null);
    history.AddOwnChanges(["c", "d"], 2);
    history.AddOwnChanges([], 2);
    history.Changes.push("F", "G");
    expect(history.Changes).toEqual(["x", "a", "b", "F", "G"]);
    expect(own()).toEqual(["ab"]);
  });

  it("keeps the part of a sent step that was not undone", () => {
    const { history, own } = start();
    history.AddOwnChanges(["a", "b", "c"], null);
    history.AddOwnChanges(["n"], 1);
    history.Changes.push("F", "G");
    expect(own()).toEqual(["a", "n"]);
  });

  it("forgets what is undone when someone joins before the engine sent the undo", () => {
    const { history, relay, sent, own } = start(["x"]);
    history.AddOwnChanges(["a"], null);
    history.AddOwnChanges(["b", "c"], 1);
    relay.unLockDocument(false, true, 1);
    history.Changes.push("F");
    expect(history.Changes).toEqual(["x", "a", "F"]);
    expect(own()).toEqual(["a"]);
    expect(sent).toEqual([[false, true, 1, undefined]]);
  });

  it("does not let a spreadsheet send the same undo twice", () => {
    const { steps } = start();
    steps.RemovePointsByDeleteIndex();
    expect(steps.SavedIndex).toBeNull();
  });

  it("leaves everything when nothing is undone", () => {
    const { history, relay, own } = start(["x"]);
    history.AddOwnChanges(["a"], null);
    relay.unLockDocument(false, true, 1);
    relay.unLockDocument(true, false, null, true);
    history.AddOwnChanges(["b"], null);
    expect(own()).toEqual(["a", "b"]);
  });
});
