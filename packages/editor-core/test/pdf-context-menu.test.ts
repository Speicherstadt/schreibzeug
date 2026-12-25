import { describe, expect, it } from "vitest";
import {
  leaveFieldWithThumbnails,
  leaveThumbnailsWithTab,
  openPdfContextMenu,
} from "../src/pdf-context-menu";

const COMMON = 0;
const THUMBNAILS = 1;

type Situation = {
  field?: { rect: number[]; page: number };
  marked?: Array<{ page: number; quads: number[][] }>;
  thumbnails?: object;
  place?: (x: number, y: number, page: number) => { X: number; Y: number };
};

const below = (x: number, y: number, page: number) => ({ X: x, Y: y + page * 1000 });

/** Eine Ansicht von 1000 × 600 neben der Vorschau; ein Punkt der Seite n liegt n × 1000 weiter unten. */
const menuIn = ({ field, marked = [], thumbnails, place = below }: Situation) => {
  const menus: unknown[] = [];
  const places: Record<string, object> = {
    editor_sdk: { left: 180, top: 10, width: 1000, height: 600 },
    "thumbnails-list": { left: 0, top: 10 },
  };
  const win = {
    document: { getElementById: (id: string) => ({ getBoundingClientRect: () => places[id] }) },
    Asc: { c_oAscPdfContextMenuTypes: { Common: COMMON, Thumbnails: THUMBNAILS } },
    AscCommon: { AscBrowser: { retinaPixelRatio: 2 } },
    AscPDF: { GetGlobalCoordsByPageCoords: place },
  };
  const api = {
    getPDFDoc: () => ({
      activeForm: field ? { GetRect: () => field.rect, GetPage: () => field.page } : null,
      mouseDownAnnot: null,
      Viewer: {
        thumbnails,
        file: { isSelectionUse: () => marked.length > 0, getSelectionQuads: () => marked },
      },
    }),
    getCurrentPage: () => 0,
    sync_ContextMenuCallback: (data: object) => menus.push(data),
  };
  openPdfContextMenu(win as never, api as never);
  return menus;
};

const MIDDLE = { Type: COMMON, X_abs: 500, Y_abs: 300 };

describe("openPdfContextMenu", () => {
  it("opens the menu below the field in use", () => {
    expect(menuIn({ field: { rect: [100, 50, 300, 70], page: 0 } })).toEqual([
      { Type: COMMON, X_abs: 100, Y_abs: 70 },
    ]);
  });

  it("opens it below the field on a turned page as well", () => {
    // Um 90° gedreht: Was auf der Seite nach unten geht, geht im Fenster nach links.
    const turned = (x: number, y: number) => ({ X: 500 - y, Y: x });
    expect(menuIn({ field: { rect: [100, 50, 300, 70], page: 0 }, place: turned })).toEqual([
      { Type: COMMON, X_abs: 430, Y_abs: 300 },
    ]);
  });

  it("opens it at the end of the marked text", () => {
    const line = (y: number) => [10, y, 90, y, 10, y + 12, 90, y + 12];
    expect(menuIn({ marked: [{ page: 0, quads: [line(100), line(120)] }] })).toEqual([
      { Type: COMMON, X_abs: 90, Y_abs: 132 },
    ]);
  });

  it("opens it in the middle of the view when nothing is chosen, or it is out of view", () => {
    expect(menuIn({})).toEqual([MIDDLE]);
    expect(menuIn({ field: { rect: [100, 50, 300, 70], page: 1 } })).toEqual([MIDDLE]);
  });

  it("opens it at the last chosen page of the thumbnails, whose sizes are in device pixels", () => {
    const thumbnails = {
      isInFocus: true,
      scrollY: 100,
      getSelectedPages: () => [0, 2],
      getDrawingPage: (page: number) => ({ pageRect: { x: 40, y: page * 200 } }),
    };
    expect(menuIn({ thumbnails })).toEqual([{ Type: THUMBNAILS, X_abs: 20 - 180 + 20, Y_abs: 150 + 20 }]);
  });
});

describe("leaveFieldWithThumbnails", () => {
  it("takes over the open field with a press on a thumbnail, and with no other", () => {
    const left: string[] = [];
    const pressOn = (id: string) => {
      const win = {
        addEventListener: (type: string, listener: (event: { target: object }) => void) => {
          if (type === "pointerdown") listener({ target: { id } });
        },
      };
      const api = { getPDFDoc: () => ({ BlurActiveObject: () => left.push(id) }) };
      leaveFieldWithThumbnails(win as never, api as never);
    };
    for (const id of ["id_viewer", "id_viewer_th", "id_vertical_scroll_th"]) pressOn(id);
    expect(left).toEqual(["id_viewer_th"]);
  });
});

describe("leaveThumbnailsWithTab", () => {
  /** Ob die Vorschau nach der Taste noch gilt, bei so vielen Feldern im PDF. */
  const after = (init: Partial<KeyboardEvent>, fields: number) => {
    const thumbnails = { isInFocus: true };
    const widgets = Array.from({ length: fields });
    const api = { getPDFDoc: () => ({ widgets, Viewer: { thumbnails } }) };
    const win = {
      addEventListener: (_type: string, listener: (event: KeyboardEvent) => void) =>
        listener(init as KeyboardEvent),
    };
    leaveThumbnailsWithTab(win as never, api as never);
    return thumbnails.isInFocus;
  };

  it("leaves them for a field, forwards and backwards", () => {
    expect(after({ key: "Tab" }, 2)).toBe(false);
    expect(after({ key: "Tab", shiftKey: true }, 1)).toBe(false);
  });

  it("stays when there is no field to go to, or with another key", () => {
    expect(after({ key: "Tab" }, 0)).toBe(true);
    expect(after({ key: "Tab", ctrlKey: true }, 1)).toBe(true);
    expect(after({ key: "Delete" }, 1)).toBe(true);
  });
});
