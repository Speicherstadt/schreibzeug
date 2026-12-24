import { describe, expect, it } from "vitest";
import { openKeyboardInFields } from "../src/pdf-keyboard";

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
  const win = {
    addEventListener: target.addEventListener.bind(target),
    document,
    AscCommon: { g_inputContext: { enableVirtualKeyboard: () => calls.push("enableVirtualKeyboard") } },
  };
  openKeyboardInFields(
    win as never,
    () => input,
    () => state.canWrite,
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
  return { calls, state, input, touch, tap };
};

const OPENED = ["enableVirtualKeyboard", "focus"];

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

  it("puts the input beside the canvas where the engine placed it inside, as on an iPhone", () => {
    const { input, tap } = phone(true);
    const canvas = document.createElement("canvas");
    const holder = document.getElementById("area_id_main") as HTMLElement;
    document.body.append(canvas);
    canvas.append(holder);
    tap();
    expect(input.closest("canvas")).toBeNull();
    expect(canvas.nextSibling).toBe(holder);
  });
});
