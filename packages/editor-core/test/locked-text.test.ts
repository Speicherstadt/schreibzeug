import { expect, it } from "vitest";
import { freeText, isTextLocked } from "../src/locked-text";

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

/** Zwei Absätze, der erste gesperrt; der Cursor an seinem Ende oder eine Auswahl über beide. */
const twoParagraphs = () => {
  const asked: string[] = [];
  const state = { type: 3, selected: false, atEnd: false };
  const CollaborativeEditing = { Add_CheckLock: (id: string | boolean) => asked.push(String(id)) };
  // common/editorscommon.js CLock: 1 ist frei, 2 die eigene, 3 die fremde Sperre.
  const lock = {
    Is_Locked: () => state.type > 2,
    Set_Type: (type: number) => {
      state.type = type;
    },
    Check: (id: string) => CollaborativeEditing.Add_CheckLock(state.type === 1 ? id : true),
  };
  const second = { ...lockable(false), IsParagraph: () => true };
  const first = {
    Lock: lock,
    IsParagraph: () => true,
    IsCursorAtEnd: () => state.atEnd,
    Get_DocumentNext: () => second,
  };
  const text = {
    CollaborativeEditing,
    IsSelectionUse: () => state.selected,
    RemoveSelection: () => {
      state.selected = false;
    },
    GetCurrentParagraph: () => (state.selected ? [first, second] : [first]),
  };
  return { api: { WordControl: { m_oLogicDocument: text } }, lock, state, asked };
};

it("frees a paragraph only for what stays in it, until the engine changes the lock", () => {
  const { api, lock, state, asked } = twoParagraphs();
  expect(freeText(api, "text")).toBe(true);
  expect(isTextLocked(api, "text")).toBe(false);
  expect(isTextLocked(api, key("Backspace"))).toBe(false);
  // Die Engine darf hier wieder schreiben, die Sperre bleibt aber die fremde.
  lock.Check("1");
  expect([asked.at(-1), lock.Is_Locked()]).toEqual(["1", true]);
  // Entf am Ende verbände zwei Absätze, eine Auswahl über beide löschte sie.
  state.atEnd = true;
  expect(freeText(api, key("Delete"))).toBe(false);
  state.selected = true;
  expect(freeText(api, key("Backspace"))).toBe(false);
  lock.Check("1");
  expect(asked.at(-1)).toBe("true");
  // Text geht nicht verloren: Er ersetzt die Auswahl nicht, sondern kommt dazu.
  expect(freeText(api, "text")).toBe(true);
  expect(state.selected).toBe(false);
  lock.Set_Type(3);
  expect(isTextLocked(api, "text")).toBe(true);
});

it("does not free the edge of a paragraph, whatever is next to it", () => {
  const { api, state } = twoParagraphs();
  // Neben einer Tabelle oder am Ende des Dokuments ist kein Absatz; die Engine nähme trotzdem den ganzen.
  const [first] = api.WordControl.m_oLogicDocument.GetCurrentParagraph();
  Object.assign(first as object, { Get_DocumentNext: () => null });
  state.atEnd = true;
  expect(freeText(api, "text")).toBe(true);
  expect(freeText(api, key("Delete"))).toBe(false);
  state.atEnd = false;
  expect(freeText(api, key("Delete"))).toBe(true);
});

it("does not write into another paragraph instead of a selected text box", () => {
  const { api, state } = twoParagraphs();
  Object.assign(api.WordControl.m_oLogicDocument, { IsTextSelectionUse: () => false });
  state.selected = true;
  expect(freeText(api, "text")).toBe(false);
  expect(state.selected).toBe(true);
});

it("lets the browser zoom, on the numeric keypad as well", () => {
  const zoom = (name: string, keyCode: number) =>
    isTextLocked(textWith("here", {}), key(name, { keyCode, ctrlKey: true }));
  // Der Tastencode des Minus dort ist der Buchstabe „m“ als Zeichen.
  expect([zoom("-", 189), zoom("-", 109), zoom("+", 107)]).toEqual([false, false, false]);
  expect(zoom("m", 77)).toBe(true);
});

it("drops a selection in a text box there, also in a table inside it", () => {
  const { api, state } = twoParagraphs();
  // Die Auswahl des Dokuments aufzuheben, verließe das Textfeld; die der Zelle allein genügt nicht.
  const box = {
    RemoveSelection: () => {
      state.selected = false;
    },
  };
  Object.assign(api.WordControl.m_oLogicDocument, {
    DrawingObjects: { selectedObjects: [{}], getTargetDocContent: () => box },
    RemoveSelection: () => {
      throw new Error("Verlässt das Textfeld");
    },
  });
  state.selected = true;
  expect(freeText(api, "text")).toBe(true);
  expect(state.selected).toBe(false);
});
