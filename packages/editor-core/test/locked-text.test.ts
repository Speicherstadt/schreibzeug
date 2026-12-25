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

/** Der Cursor in einem Absatz zwischen zwei anderen; gesperrt ist, wer genannt ist. */
const textWith = (
  taken: "here" | "previous" | "next",
  { atBegin = false, atEnd = false, selected = false },
) => {
  const paragraph = (name: string) => ({ ...lockable(taken === name), IsParagraph: () => true });
  return {
    WordControl: {
      m_oLogicDocument: {
        IsSelectionUse: () => selected,
        GetCurrentParagraph: () => [
          {
            ...paragraph("here"),
            IsCursorAtBegin: () => atBegin,
            IsCursorAtEnd: () => atEnd,
            Get_DocumentPrev: () => paragraph("previous"),
            Get_DocumentNext: () => paragraph("next"),
          },
        ],
      },
    },
  };
};

it("lets Enter through at the end of someone else's paragraph, where the engine needs no lock", () => {
  expect(isTextLocked(textWith("here", { atEnd: true }), key("Enter"))).toBe(false);
  expect(isTextLocked(textWith("here", { atEnd: true }), "text")).toBe(true);
  // Zeilen- und Seitenumbruch brauchen die Sperre auch dort; ohne sie machte die Engine ein Enter daraus.
  for (const init of [{ shiftKey: true }, { ctrlKey: true }, { metaKey: true }])
    expect(isTextLocked(textWith("here", { atEnd: true }), key("Enter", init))).toBe(true);
  expect(isTextLocked(textWith("here", {}), key("Enter"))).toBe(true);
  expect(isTextLocked(textWith("here", { atEnd: true, selected: true }), key("Enter"))).toBe(true);
});

it("looks at the paragraph that Backspace or Delete would join as well", () => {
  expect(isTextLocked(textWith("previous", { atBegin: true }), key("Backspace"))).toBe(true);
  expect(isTextLocked(textWith("previous", {}), key("Backspace"))).toBe(false);
  expect(isTextLocked(textWith("previous", { atBegin: true, selected: true }), key("Backspace"))).toBe(false);
  expect(isTextLocked(textWith("next", { atEnd: true }), key("Delete"))).toBe(true);
  expect(isTextLocked(textWith("next", {}), key("Delete"))).toBe(false);
  expect(isTextLocked(textWith("next", { atEnd: true }), "text")).toBe(false);
});
