import { expect, it } from "vitest";
import { isTextLocked } from "../src/locked-text";

const lockable = (isLocked: boolean) => ({ Lock: { Is_Locked: () => isLocked, Set_Type: () => {} } });

/** Eine Folie mit einem ausgewählten Textfeld, der Cursor darin oder nicht. */
const slideWith = ({ box = false, slide = false, cursor = true }) => ({
  WordControl: {
    m_oLogicDocument: {
      GetCurrentSlide: () => ({ deleteLock: lockable(slide) }),
      GetCurrentController: () => ({
        selectedObjects: [lockable(box)],
        getTargetDocContent: () => (cursor ? {} : null),
      }),
    },
  },
});

const key = (name: string, init: KeyboardEventInit = {}) =>
  new KeyboardEvent("keydown", { key: name, ...init });
const bold = key("b", { ctrlKey: true });

it("lets a presentation have the keys that check no lock there", () => {
  const api = slideWith({ box: true });
  for (const each of ["a", "Enter", "Backspace", "Delete", "Tab", "ArrowLeft"])
    expect(isTextLocked(api, key(each))).toBe(false);
  expect(isTextLocked(api, "text")).toBe(false);
  expect(isTextLocked(api, bold)).toBe(true);
  // Neue Folie und Speichern hängen nicht am Textfeld.
  for (const each of ["m", "s"]) expect(isTextLocked(api, key(each, { ctrlKey: true }))).toBe(false);
});

it("knows when nothing or only the slide is taken, or no text is edited", () => {
  expect(isTextLocked(slideWith({}), bold)).toBe(false);
  expect(isTextLocked(slideWith({ slide: true }), bold)).toBe(true);
  expect(isTextLocked(slideWith({ box: true, cursor: false }), bold)).toBe(false);
  expect(isTextLocked({}, bold)).toBe(false);
});
