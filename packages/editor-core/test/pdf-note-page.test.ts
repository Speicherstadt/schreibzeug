import { describe, expect, it } from "vitest";
import type { CommentApi } from "../src/engine-types";
import { createNotePage } from "../src/pdf-note-page";
import { fakeCommentData } from "./fake-engine";

/** Drei Seiten; gelesen wird die zweite, der Zeiger liegt auf der dritten. */
const setup = () => {
  const [first, second, third] = [{}, {}, {}];
  const viewer = {
    currentPage: 1,
    pagesInfo: { pages: [first, second, third] },
    getPageByCoords: (_x: number, _y: number): { index: number; x: number; y: number } | null => ({
      index: 2,
      x: 5,
      y: 5,
    }),
  };
  const pdf: { Viewer: typeof viewer; mouseDownAnnot: { IsLink: () => boolean } | null } = {
    Viewer: viewer,
    mouseDownAnnot: null,
  };
  const notePage = createNotePage({ getPDFDoc: () => pdf } as never);
  const added: (number | undefined)[] = [];
  const comments = notePage.adding({
    // Wie AddComment in pdf/src/document.js: die Seite am letzten Punkt des Zeigers.
    asc_addComment: () => {
      // Ebenfalls dort: Ist eine Anmerkung angeklickt, wird es ein Kommentar zu ihr und keine Notiz auf der Seite.
      if (!pdf.mouseDownAnnot) added.push(viewer.getPageByCoords(0, 0)?.index);
      return "1_1";
    },
  } as Partial<CommentApi> as CommentApi);
  return { viewer, pdf, notePage, added, add: () => comments.asc_addComment(fakeCommentData()) };
};

describe("the page of a new note", () => {
  it("is the one read when the note was begun, wherever the pointer is and the reader goes", () => {
    const { viewer, notePage, added, add } = setup();
    notePage.choose();
    viewer.currentPage = 0;
    expect(add()).toBe("1_1");
    expect(added).toEqual([1]);
    expect(viewer.getPageByCoords(0, 0)?.index, "the engine finds pages as before").toBe(2);
  });

  it("is the one under a right click", () => {
    const { notePage, added, add } = setup();
    notePage.choose(notePage.at({ x: 0, y: 0 }));
    add();
    expect(added).toEqual([2]);
  });

  it("is still the one under the right click when another goes while the menu is open", () => {
    const { viewer, notePage, added, add } = setup();
    const clicked = notePage.at({ x: 0, y: 0 });
    viewer.pagesInfo.pages.splice(0, 1);
    viewer.currentPage = 0;
    notePage.choose(clicked);
    add();
    expect(added).toEqual([1]);
  });

  it("is the one read after a click on a link, and other annotations keep their comment", () => {
    const { pdf, notePage, added, add } = setup();
    const link = { IsLink: () => true };
    pdf.mouseDownAnnot = link;
    notePage.choose();
    add();
    expect(added).toEqual([1]);
    expect(pdf.mouseDownAnnot, "the link stays the one clicked").toBe(link);
    pdf.mouseDownAnnot = { IsLink: () => false };
    add();
    expect(added).toEqual([1]);
  });

  it("stays the same page when another goes, and is the one read when it is gone itself", () => {
    const { viewer, notePage, added, add } = setup();
    notePage.choose();
    viewer.pagesInfo.pages.splice(0, 1);
    add();
    viewer.pagesInfo.pages.splice(0, 1);
    viewer.currentPage = 0;
    add();
    expect(added).toEqual([0, 0]);
  });
});
