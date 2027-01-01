import { describe, expect, it } from "vitest";
import { type ListChange, mergeSlideLists } from "../src/list-changes";

const [ADD, REMOVE] = [1, 2];

type Slide = { name: string };
type Tracked = { m_pData: { Data: unknown }; m_aPositions: (number | false)[] };
type Presentation = { Slides: Slide[]; m_oContentChanges: { m_aChanges: Tracked[] } };

/** Wie sdkjs `CChangesDrawingsContentPresentation`; gesendet werden die Stellen aus `m_oContentChanges`. */
const createChange = (ran: string[] = []) => {
  class Change implements ListChange {
    UseArray = false;
    PosArray: (number | false)[] = [];
    constructor(
      readonly Class: Presentation,
      readonly Type: number,
      readonly Pos: number,
      readonly Items: Slide[],
      readonly isAdd = Type === ADD,
    ) {}
    IsAdd() {
      return this.isAdd;
    }
    private_GetChangedArray() {
      return this.Class.Slides;
    }
    Load() {
      ran.push("Load");
    }
    Undo() {
      ran.push("Undo");
    }
    Redo() {
      ran.push("Redo");
    }
    RefreshRecalcData() {}
    Merge(_own: ListChange) {
      return true;
    }
    ConvertToSimpleActions() {
      return this.Items.map((Item, index) => ({
        Item,
        Pos: this.UseArray ? (this.PosArray[index] ?? false) : this.Pos,
        Add: this.isAdd,
      }));
    }
  }
  mergeSlideLists({
    AscDFH: {
      CChangesDrawingsContentPresentation: Change,
      historyitem_Presentation_AddSlide: ADD,
      historyitem_Presentation_RemoveSlide: REMOVE,
    },
  });
  return Change;
};

type Sent = { type: number; isAdd: boolean; place: number; slide: Slide }[];

const setup = (count: number) => {
  const Change = createChange();
  const slides = Array.from({ length: count }, (_, index) => ({ name: "abcdefgh"[index] ?? "" }));
  const person = () => {
    const presentation: Presentation = { Slides: [...slides], m_oContentChanges: { m_aChanges: [] } };
    let unsent: InstanceType<typeof Change>[] = [];
    const run = (type: number, place: number, slide: Slide) => {
      const own = new Change(presentation, type, place, [slide]);
      own.Redo();
      unsent.push(own);
      presentation.m_oContentChanges.m_aChanges.push({ m_pData: { Data: own }, m_aPositions: [place] });
    };
    const at = (place: number) => presentation.Slides[place] as Slide;
    const load = ({ type, isAdd, place, slide }: Sent[number], own: ListChange[] = []) => {
      const change = new Change(presentation, type, -1, [slide], isAdd);
      change.UseArray = true;
      change.PosArray = [place];
      for (const step of own) change.Merge(step);
      change.Load();
    };
    return {
      state: () => presentation.Slides.map(({ name }) => name).join(""),
      count: () => presentation.Slides.length,
      remove: (place: number) => run(REMOVE, place, at(place)),
      move: (from: number, to: number) => {
        const slide = at(from);
        run(REMOVE, from, slide);
        run(ADD, to, slide);
      },
      /** Wie Refresh_BinaryData: Was `false` ist, geht nicht mit. */
      send: (): { sent: Sent; steps: InstanceType<typeof Change>[] } => {
        for (const { m_pData, m_aPositions } of presentation.m_oContentChanges.m_aChanges)
          Object.assign(m_pData.Data as object, { UseArray: true, PosArray: m_aPositions });
        const steps = unsent;
        unsent = [];
        presentation.m_oContentChanges.m_aChanges = [];
        const sent = steps.flatMap((step) =>
          step.ConvertToSimpleActions().map(({ Item, Pos, Add }) => ({
            type: step.Type,
            isAdd: Add,
            place: Pos as number,
            slide: Item,
          })),
        );
        return { sent, steps };
      },
      hear: (sent: Sent) => {
        for (const step of sent) load(step, unsent);
      },
      /** Wie UndoOwnPoint: dieselben Schritte rückwärts, eingespielt und gesendet. */
      undo: (steps: InstanceType<typeof Change>[]): Sent => {
        const back = steps.toReversed().flatMap((step) =>
          step.ConvertToSimpleActions().map(({ Item, Pos, Add }) => ({
            type: step.Type,
            isAdd: !Add,
            place: Pos as number,
            slide: Item,
          })),
        );
        for (const step of back) load(step);
        return back;
      },
    };
  };
  return { anna: person(), ben: person() };
};
type Person = ReturnType<typeof setup>["anna"];

/** Anna kommt zuerst am Relay an; Ben nimmt ihre Schritte auf, bevor er sendet. */
const exchange = (anna: Person, ben: Person) => {
  const annas = anna.send();
  ben.hear(annas.sent);
  const bens = ben.send();
  anna.hear(bens.sent);
  return { annas: annas.steps, bens: bens.steps };
};

describe("mergeSlideLists", () => {
  it("keeps a slide once that two people move, where the later one put it", () => {
    const { anna, ben } = setup(5);
    anna.move(0, 3);
    ben.move(0, 1);
    exchange(anna, ben);
    expect([anna.state(), ben.state()]).toEqual(["bacde", "bacde"]);
  });

  it("keeps the order of the engine for different slides", () => {
    const { anna, ben } = setup(3);
    anna.move(2, 0);
    ben.move(0, 2);
    exchange(anna, ben);
    expect([anna.state(), ben.state()]).toEqual(["cba", "cba"]);
  });

  it("brings a slide back once when one moved it, the other deleted it and both undo", () => {
    const { anna, ben } = setup(3);
    anna.move(0, 1);
    const { sent: moved, steps: annas } = anna.send();
    ben.hear(moved);
    ben.remove(1);
    const { sent: removed, steps: bens } = ben.send();
    anna.hear(removed);
    ben.hear(anna.undo(annas));
    anna.hear(ben.undo(bens));
    // Annas „Rückgängig“ hat sie schon zurückgeholt; Bens lässt sie dort.
    expect([anna.state(), ben.state()]).toEqual(["abc", "abc"]);
  });

  it("does not put a slide in front when the move undone had not found it any more", () => {
    const { anna, ben } = setup(3);
    anna.remove(1);
    ben.move(1, 2);
    const { bens } = exchange(anna, ben);
    expect([anna.state(), ben.state()]).toEqual(["acb", "acb"]);
    anna.hear(ben.undo(bens));
    expect([anna.state(), ben.state()]).toEqual(["ac", "ac"]);
  });

  it("leaves the shapes of a slide, which the same class of the engine carries, to the engine", () => {
    const ran: string[] = [];
    const Change = createChange(ran);
    const presentation: Presentation = { Slides: [], m_oContentChanges: { m_aChanges: [] } };
    const shape = new Change(presentation, 3, 0, [{ name: "shape" }], true);
    shape.UseArray = true;
    shape.PosArray = [false];
    shape.Load();
    shape.Undo();
    shape.Redo();
    expect(ran).toEqual(["Load", "Undo", "Redo"]);
    expect(presentation.Slides).toEqual([]);
    expect(shape.ConvertToSimpleActions()).toHaveLength(1);
  });

  it("ends up the same for both after any moves and deletions, each slide once", () => {
    // Fester Startwert (Lehmer), damit jeder Lauf derselbe ist.
    let seed = 604;
    const random = (below: number) => {
      seed = (seed * 48_271) % 2_147_483_647;
      return seed % below;
    };
    for (let round = 0; round < 500; round++) {
      const { anna, ben } = setup(6);
      for (let turn = 0; turn < 4; turn++) {
        for (const person of [anna, ben])
          for (let step = random(3); step > 0 && person.count() > 1; step--) {
            const count = person.count();
            if (random(5) === 0) person.remove(random(count));
            else person.move(random(count), random(count));
          }
        const [first, second] = random(2) === 0 ? [anna, ben] : [ben, anna];
        const { annas, bens } = exchange(first, second);
        if (random(3) === 0) second.hear(first.undo(annas));
        if (random(3) === 0) first.hear(second.undo(bens));
        expect(anna.state(), `round ${round}, turn ${turn}`).toBe(ben.state());
        expect(new Set(anna.state()).size).toBe(anna.count());
      }
    }
  });
});
