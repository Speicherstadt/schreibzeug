import { describe, expect, it } from "vitest";
import { type CommentEvent, initialCommentsState, reduceComments } from "../src/comment-state";
import { pdfCommentEvents } from "../src/pdf-comments";
import { fakeCommentData } from "./fake-engine";

const data = (text: string) => {
  const comment = fakeCommentData();
  comment.asc_putText(text);
  return comment;
};

/** Die Kommentare, nachdem die Engine das der Reihe nach gemeldet hat; `annots` stehen im PDF. */
const listAfter = (
  annots: string[],
  report: (events: ReturnType<typeof pdfCommentEvents>) => CommentEvent[],
) => {
  const doc = { GetAnnotById: (id: string) => (annots.includes(id) ? {} : undefined) };
  const events = pdfCommentEvents({ getPDFDoc: () => doc } as never);
  return report(events)
    .reduce(reduceComments, initialCommentsState)
    .comments.map(({ text }) => text);
};

describe("comments of a PDF", () => {
  // Ein Textfeld mit Kommentar aus einem angehängten PDF, bei der zweiten Person und beim Wiederholen.
  it("lists a comment the engine only reports as changed, if its annotation is in the PDF", () => {
    expect(listAfter(["1_1"], (events) => [events.asc_onChangeCommentData("1_1", data("Eins"))])).toEqual([
      "Eins",
    ]);
  });

  it("does not bring back a note taken back, whose annotation is gone", () => {
    expect(
      listAfter([], (events) => [
        events.asc_onAddComment("1_1", data("Eins")),
        events.asc_onRemoveComment("1_1"),
        events.asc_onChangeCommentData("1_1", data("Eins")),
      ]),
    ).toEqual([]);
  });
});
