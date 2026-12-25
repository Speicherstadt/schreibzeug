import { describe, expect, it } from "vitest";
import {
  finishWordBeforeSave,
  finishWordOnTouch,
  keepComposedWord,
  openKeyboardInFields,
  takeInputOutOfCanvas,
} from "../src/pdf-keyboard";

type Point = [x: number, y: number];

/** Ein Frame mit dem Eingabefeld der Engine; `calls` hält fest, was mit ihm geschieht. */
const phone = (canWrite: boolean) => {
  document.body.innerHTML = '<div id="area_id_main"><textarea id="area_id"></textarea></div>';
  const input = document.querySelector("textarea") as HTMLTextAreaElement;
  const calls: string[] = [];
  input.addEventListener("focus", () => calls.push("focus"));
  input.addEventListener("blur", () => calls.push("blur"));
  const target = new EventTarget();
  const state = { canWrite };
  const menu = { opens: () => {} };
  const win = {
    addEventListener: target.addEventListener.bind(target),
    document,
    AscCommon: {
      g_inputContext: {
        apiCompositeEnd: () => calls.push("apiCompositeEnd"),
        setReadOnlyWrapper: (readOnly: boolean) => calls.push(`readOnly ${readOnly}`),
      },
    },
  };
  openKeyboardInFields(
    win as never,
    () => input,
    () => state.canWrite,
    (listener) => {
      menu.opens = listener;
    },
  );
  const points = (list: Point[]) => list.map(([clientX, clientY]) => ({ clientX, clientY }));
  const touch = (type: string, touches: Point[], changed: Point[]) => {
    const event = new Event(type, { cancelable: true });
    target.dispatchEvent(Object.assign(event, { touches: points(touches), changedTouches: points(changed) }));
    return event;
  };
  const tap = (from: Point = [100, 100], to: Point = from) => {
    touch("touchstart", [from], [from]);
    return touch("touchend", [], [to]);
  };
  return { calls, menu, state, input, touch, tap, win };
};

const OPENED = ["readOnly false", "focus"];

describe("openKeyboardInFields", () => {
  it("gives the engine the keys after a tap into a field, editable first, and drops the mouse events", () => {
    const { calls, tap } = phone(true);
    expect(tap([100, 100], [120, 80]).defaultPrevented).toBe(true);
    expect(calls).toEqual(OPENED);
  });

  it("does nothing when the finger scrolls or two fingers zoom", () => {
    const { calls, touch, tap } = phone(true);
    expect(tap([100, 100], [100, 79]).defaultPrevented).toBe(false);
    touch("touchstart", [[100, 100]], [[100, 100]]);
    const second: Point = [200, 200];
    touch("touchstart", [[100, 100], second], [second]);
    touch("touchend", [[100, 100]], [second]);
    touch("touchend", [], [[100, 100]]);
    expect(calls).toEqual([]);
  });

  it("does nothing when the finger scrolls away and comes back to where it started", () => {
    const { calls, touch } = phone(true);
    touch("touchstart", [[100, 100]], [[100, 100]]);
    for (const y of [60, 20, 60, 95]) touch("touchmove", [[100, y]], [[100, y]]);
    touch("touchend", [], [[100, 95]]);
    expect(calls).toEqual([]);
  });

  it("forgets a touch the browser cancelled, so the next one may scroll over the field", () => {
    const { calls, touch, tap } = phone(true);
    touch("touchstart", [[100, 100]], [[100, 100]]);
    touch("touchcancel", [], [[100, 100]]);
    tap([100, 190], [100, 100]);
    expect(calls).toEqual([]);
  });

  it("leaves the focus alone when the touch opened the context menu, and takes the next tap", () => {
    const { calls, menu, touch, tap } = phone(true);
    touch("touchstart", [[100, 100]], [[100, 100]]);
    menu.opens();
    expect(touch("touchend", [], [[100, 100]]).defaultPrevented).toBe(false);
    expect(calls).toEqual([]);
    tap();
    expect(calls).toEqual(OPENED);
  });

  it("takes the keys back after a tap beside the field, if the engine has them", () => {
    const { calls, state, tap } = phone(false);
    expect(tap().defaultPrevented).toBe(false);
    expect(calls).toEqual([]);
    state.canWrite = true;
    tap();
    state.canWrite = false;
    tap();
    expect(calls).toEqual([...OPENED, "blur"]);
  });
});

describe("finishWordOnTouch", () => {
  it("takes over an unconfirmed word when the finger comes down, before the engine handles the tap", () => {
    const { calls, touch, win } = phone(true);
    finishWordOnTouch(win as never);
    touch("touchstart", [[100, 100]], [[100, 100]]);
    expect(calls).toEqual(["apiCompositeEnd"]);
  });
});

describe("finishWordBeforeSave", () => {
  it("takes over an unconfirmed word before the engine leaves the field and saves", () => {
    const { calls, win } = phone(true);
    const changes = new Uint8Array([1]);
    const renderer = {
      Save() {
        calls.push(this === renderer ? "Save" : "Save without its renderer");
        return changes;
      },
    };
    finishWordBeforeSave(win as never, renderer);
    expect(renderer.Save()).toBe(changes);
    expect(calls).toEqual(["apiCompositeEnd", "Save"]);
  });
});

describe("keepComposedWord", () => {
  /** Beendet ein Wort, wie die Engine zu zweit: Ohne Hilfe schreibt sie es nicht noch einmal. */
  const endWord = ({
    isOpen = true,
    isWaiting = false,
    isComposing = true,
    word = "Anna",
    isAlone = false,
    isInDocumentHistory = false,
    steps = 1,
  } = {}) => {
    const calls: string[] = [];
    const activeForm = {
      IsInForm: () => isOpen,
      SetNeedCommit: (isNeeded: boolean) => calls.push(`SetNeedCommit ${isNeeded}`),
    };
    const LocalHistory = { Index: steps - 1 };
    const api = {
      compositeInput: isComposing
        ? { startPoint: 0, canSquashChanges: () => isAlone, getMaxPos: () => word.length }
        : null,
      Begin_CompositeInput() {},
      End_CompositeInput() {
        calls.push(this.compositeInput?.canSquashChanges() ? "end with EnterText" : "end");
      },
      getPDFDoc: () => ({
        activeForm,
        LocalHistory,
        GetHistory: () => (isInDocumentHistory ? { Index: 5 } : LocalHistory),
        CollaborativeEditing: { Get_GlobalLock: () => isWaiting },
      }),
    };
    keepComposedWord(api as never);
    api.End_CompositeInput();
    return calls;
  };

  /** Beginnt ein Wort; was davor geschieht. */
  const beginWord = ({ isOpen = true, canWrite = true, isAlone = false, hasForm = true } = {}) => {
    const calls: string[] = [];
    const doc = {
      activeForm: hasForm ? { IsInForm: () => isOpen, canBeginCompositeInput: () => canWrite } : null,
      CollaborativeEditing: { Is_SingleUser: () => isAlone },
      SetLocalHistory: () => calls.push("history of the field"),
    };
    const api = {
      Begin_CompositeInput: () => calls.push("begin"),
      End_CompositeInput: () => {},
      getPDFDoc: () => doc,
    };
    keepComposedWord(api as never);
    api.Begin_CompositeInput();
    return calls;
  };

  it("begins a word in the history of the open field when others are there", () => {
    expect(beginWord()).toEqual(["history of the field", "begin"]);
  });

  it("leaves the history alone when alone, outside a field and in a check box or list", () => {
    for (const situation of [{ isAlone: true }, { isOpen: false }, { canWrite: false }, { hasForm: false }])
      expect(beginWord(situation)).toEqual(["begin"]);
  });

  it("has the engine enter the word in an open form field like typed text", () => {
    expect(endWord()).toEqual(["end with EnterText"]);
  });

  it("keeps the word as it stands while the engine waits for the relay", () => {
    expect(endWord({ isWaiting: true })).toEqual(["end", "SetNeedCommit true"]);
  });

  it("goes back in the history of the document only when alone", () => {
    const isInDocumentHistory = true;
    expect(endWord({ isInDocumentHistory, isAlone: true, steps: 0 })).toEqual(["end with EnterText"]);
    expect(endWord({ isInDocumentHistory })).toEqual(["end", "SetNeedCommit true"]);
  });

  it("has nothing to keep from a cancelled word", () => {
    expect(endWord({ isWaiting: true, word: "" })).toEqual(["end"]);
  });

  it("keeps the word as it stands once its steps are gone", () => {
    expect(endWord({ steps: 0 })).toEqual(["end", "SetNeedCommit true"]);
  });

  it("only ends the input outside a form field or without a word", () => {
    expect(endWord({ isOpen: false })).toEqual(["end"]);
    expect(endWord({ isComposing: false })).toEqual(["end"]);
  });
});

describe("takeInputOutOfCanvas", () => {
  it("puts the input beside the canvas where the engine placed it inside, as on an iPhone", () => {
    const { input } = phone(true);
    const canvas = document.createElement("canvas");
    const holder = document.getElementById("area_id_main") as HTMLElement;
    document.body.append(canvas);
    canvas.append(holder);
    takeInputOutOfCanvas(input);
    expect(input.closest("canvas")).toBeNull();
    expect(canvas.nextSibling).toBe(holder);
  });

  it("leaves it where it is elsewhere", () => {
    const { input } = phone(true);
    const { innerHTML } = document.body;
    takeInputOutOfCanvas(input);
    expect(document.body.innerHTML).toBe(innerHTML);
  });
});
