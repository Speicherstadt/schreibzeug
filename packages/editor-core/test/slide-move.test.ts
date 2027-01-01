import { expect, it } from "vitest";
import { keepCommentsOfMovedSlides } from "../src/slide-move";

/** Wie sdkjs slide/Editor/Format/Presentation.js: Das Verschieben nimmt die Folie heraus und setzt sie wieder ein. */
const createPresentation = () => {
  const slide = (id: string) =>
    Object.create(
      {
        removeComment(this: { comments: string[] }, comment: string) {
          this.comments = this.comments.filter((kept) => kept !== comment);
        },
      },
      { id: { value: id }, comments: { value: [`zu ${id}`], writable: true } },
    ) as { id: string; comments: string[]; removeComment(id: string, isForced: boolean): void };
  const presentation = {
    Slides: ["a", "b", "c"].map(slide),
    removeSlide(index: number) {
      const [removed] = this.Slides.splice(index, 1);
      if (!removed) throw new Error("No slide.");
      for (const comment of removed.comments) removed.removeComment(comment, true);
      return removed;
    },
    moveSlides(indexes: number[], to: number) {
      if (to < 0) throw new Error("No such place.");
      const moved = [...indexes].reverse().map((index) => this.removeSlide(index));
      this.Slides.splice(to, 0, ...moved.reverse());
    },
    // Das Ziehen geht in der Engine nicht über `moveSlides`.
    shiftSlides(to: number, indexes: number[]) {
      const moved = [...indexes].reverse().map((index) => this.removeSlide(index));
      this.Slides.splice(to, 0, ...moved.reverse());
      return to;
    },
  };
  const state = () => presentation.Slides.map(({ id, comments }) => [id, ...comments].join(": "));
  return { presentation, state };
};

it("keeps the comments of slides that move, with the keys and by dragging", () => {
  const { presentation, state } = createPresentation();
  keepCommentsOfMovedSlides(presentation);
  presentation.moveSlides([0, 1], 1);
  expect(state()).toEqual(["c: zu c", "a: zu a", "b: zu b"]);
  expect(presentation.shiftSlides(0, [2])).toBe(0);
  expect(state()).toEqual(["b: zu b", "c: zu c", "a: zu a"]);
});

it("leaves removing comments to the engine again afterwards, also when moving fails", () => {
  const { presentation, state } = createPresentation();
  keepCommentsOfMovedSlides(presentation);
  presentation.moveSlides([0], 1);
  expect(() => presentation.moveSlides([0], -1)).toThrow("No such place.");
  presentation.Slides[1]?.removeComment("zu a", true);
  expect(state()).toEqual(["b: zu b", "a", "c: zu c"]);
});
