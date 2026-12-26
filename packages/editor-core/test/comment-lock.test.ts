import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { addWithLock, followComment } from "../src/comment-lock";

/** Ein Absatz „1“, zu zweit bearbeitet; das Relay antwortet mit `state.reply`, oder gar nicht. */
const together = () => {
  const state = {
    isCollaboration: true,
    isGlobal: false,
    isOther: false,
    isOffline: false,
    canAdd: true,
    isFixed: false,
    reply: { lock: {} } as object | null,
  };
  const lock = { Is_Locked: () => state.isOther, Set_Type: vi.fn() };
  const askLock = vi.fn((_ids?: unknown, answer?: (result: unknown) => void) => {
    if (state.reply) answer?.(state.reply);
  });
  const relay = { _CoAuthoringApi: { _locks: {} as Record<string, { state: number }> }, askLock };
  const common = {
    changestype_Paragraph_Content: 1,
    c_oAscLockTypes: { kLockTypeMine: 2 },
    g_oTableId: { Get_ById: () => ({ Lock: lock }) },
    CollaborativeEditing: {
      isCollaboration: () => state.isCollaboration,
      Get_GlobalLock: () => state.isGlobal,
      Add_Unlock2: vi.fn(),
    },
  };
  // Wie die Engine (word/Editor/CollaborativeEditing.js OnEnd_CheckLock).
  const check = (_type: number, _data: null, _free: false, _ignore: boolean, done: (no: boolean) => void) => {
    if (state.isOther || state.isFixed || state.isGlobal) done(true);
    else relay.askLock(["1"], (result) => done(Boolean((result as { error?: string }).error)));
    return true;
  };
  const api = {
    isViewMode: false,
    isActionWithRestriction: () => state.isOffline,
    CoAuthoringApi: relay,
    WordControl: {
      m_oLogicDocument: {
        CanAddComment: () => state.canAdd,
        GetCurrentParagraph: () => [{ Lock: lock }],
        IsEditCommentsMode: () => false,
        Document_Is_SelectionLocked: check,
      },
    },
  };
  const add = vi.fn(() => "id");
  return {
    state,
    api,
    relay,
    askLock,
    lock,
    common,
    add,
    run: () => addWithLock({ AscCommon: common }, api, add),
  };
};

describe("addWithLock", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["working alone", { isCollaboration: false }],
    ["the connection is lost", { isOffline: true }],
    ["the engine splits nothing", { canAdd: false }],
  ])("adds at once without asking when %s", (_name, change) => {
    const { state, askLock, run } = together();
    Object.assign(state, change);
    expect(run()).toBe("id");
    expect(askLock).not.toHaveBeenCalled();
  });

  it("adds once the relay has granted the paragraph, and leaves askLock as it was", async () => {
    const { relay, askLock, add, run } = together();
    await expect(run()).resolves.toBe("id");
    expect(askLock).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledTimes(1);
    expect(relay.askLock).toBe(askLock);
  });

  it("tries again after a refusal, and input waits so long", async () => {
    const { state, api, add, run } = together();
    const onDone = vi.fn();
    const isWaiting = followComment(api, onDone);
    state.reply = { error: "Already locked by ben" };
    const added = run();
    await vi.advanceTimersByTimeAsync(500);
    expect(add).not.toHaveBeenCalled();
    expect(isWaiting()).toBe(true);
    expect(onDone).not.toHaveBeenCalled();
    state.reply = { lock: {} };
    await vi.advanceTimersByTimeAsync(50);
    await expect(added).resolves.toBe("id");
    expect(isWaiting()).toBe(false);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("does not count a grant while the other person's change is not applied yet", async () => {
    const { state, relay, askLock, add, run } = together();
    askLock.mockImplementationOnce((_ids, answer) => {
      state.isOther = true;
      answer?.({ lock: {} });
    });
    const added = run();
    await vi.advanceTimersByTimeAsync(200);
    expect(add).not.toHaveBeenCalled();
    state.isOther = false;
    await vi.advanceTimersByTimeAsync(50);
    await expect(added).resolves.toBe("id");
    expect(relay.askLock).toBe(askLock);
  });

  // Ein Inhaltssteuerelement, das niemand löschen darf (word/Editor/Paragraph.js Document_Is_SelectionLocked).
  it("does not wait where the place itself is locked, and the engine refuses as it does alone", async () => {
    const { state, askLock, add, run } = together();
    state.isFixed = true;
    add.mockReturnValue(null as never);
    await expect(run()).resolves.toBeNull();
    expect(add).toHaveBeenCalledTimes(1);
    expect(askLock).not.toHaveBeenCalled();
  });

  it("goes on waiting while the engine applies a change", async () => {
    const { state, add, run } = together();
    state.reply = { error: "Already locked by ben" };
    const added = run();
    Object.assign(state, { reply: { lock: {} }, isGlobal: true });
    await vi.advanceTimersByTimeAsync(200);
    expect(add).not.toHaveBeenCalled();
    state.isGlobal = false;
    await vi.advanceTimersByTimeAsync(50);
    await expect(added).resolves.toBe("id");
  });

  // Etwa gleich nach dem Beitritt: Die Engine fragt noch nach einer anderen Sperre und nimmt so lange nichts an.
  it("waits while the engine takes nothing yet, instead of being refused", async () => {
    const { state, askLock, add, run } = together();
    state.isGlobal = true;
    const added = run();
    await vi.advanceTimersByTimeAsync(200);
    expect(add).not.toHaveBeenCalled();
    state.isGlobal = false;
    await vi.advanceTimersByTimeAsync(50);
    await expect(added).resolves.toBe("id");
    expect(askLock).toHaveBeenCalledTimes(1);
  });

  it("refuses at once in Final, Original and a mail merge preview", async () => {
    const { state, api, add, run } = together();
    state.isGlobal = true;
    Object.assign(api.WordControl.m_oLogicDocument, { IsViewModeInReview: () => true });
    add.mockReturnValue(null as never);
    const added = Promise.resolve(run());
    const settled = vi.fn();
    void added.then(settled);
    await vi.advanceTimersByTimeAsync(9_000);
    expect(settled).toHaveBeenCalledWith(null);
    expect(followComment(api, () => {})()).toBe(false);
  });

  it("takes a lock the relay granted after the refusal", async () => {
    const { state, relay, lock, common, run } = together();
    state.reply = { error: "1-lock" };
    relay._CoAuthoringApi._locks = { "1": { state: 2 } };
    void run();
    await vi.advanceTimersByTimeAsync(0);
    expect(lock.Set_Type).toHaveBeenCalledWith(2, true);
    expect(common.CollaborativeEditing.Add_Unlock2).toHaveBeenCalled();
  });

  it("gives up after ten seconds, and a late answer adds nothing", async () => {
    const { askLock, add, api, run } = together();
    const late: ((result: unknown) => void)[] = [];
    askLock.mockImplementation((_ids, answer) => {
      if (answer) late.push(answer);
    });
    const isWaiting = followComment(api, () => {});
    const added = run();
    await vi.advanceTimersByTimeAsync(10_000);
    await expect(added).resolves.toBeNull();
    expect(isWaiting()).toBe(false);
    for (const answer of late) answer({ lock: {} });
    expect(add).not.toHaveBeenCalled();
  });

  it("gives up when the connection is lost meanwhile", async () => {
    const { state, add, run } = together();
    state.reply = { error: "Already locked by ben" };
    const added = run();
    state.isOffline = true;
    await vi.advanceTimersByTimeAsync(50);
    await expect(added).resolves.toBeNull();
    expect(add).not.toHaveBeenCalled();
  });
});
