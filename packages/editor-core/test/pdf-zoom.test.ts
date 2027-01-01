import { expect, it } from "vitest";
import { keepPagesVisible, resizePdf } from "../src/pdf-zoom";

/** Rechnet wie pdf/src/viewer.js: 20 px Rand auf jeder Seite, eine Seite von 800 × 1000 px. */
const viewerIn = (width: number, height: number) => {
  const viewer = {
    width,
    height,
    calculateZoomToWidth() {
      return (this.width - 40) / 800;
    },
    calculateZoomToHeight() {
      return Math.min((this.width - 40) / 800, (this.height - 40) / 1000);
    },
  };
  keepPagesVisible(viewer);
  return viewer;
};

it("leaves the zoom that fits as it is", () => {
  expect(viewerIn(840, 540).calculateZoomToWidth()).toBe(1);
  expect(viewerIn(840, 540).calculateZoomToHeight()).toBe(0.5);
});

it("keeps it above zero without room, and fits again with more", () => {
  const viewer = viewerIn(40, 20);
  expect(viewer.calculateZoomToWidth()).toBe(0.05);
  expect(viewer.calculateZoomToHeight()).toBe(0.05);
  viewer.width = 440;
  expect(viewer.calculateZoomToWidth()).toBe(0.5);
});

it("lets zooming out end at the whole page, whatever the zoom was in less room", () => {
  const smallestIn = (width: number, height: number) => {
    const place = { zoom: 1, scrollY: 0, scrollMaxY: 0, m_oScrollVerApi: { scrollToY: () => {} } };
    const viewer = Object.assign(viewerIn(40, 20), place);
    // Der kleinste Zoom aus einem schmaleren Rahmen.
    const control = { m_nZoomValueMin: 5 };
    const Resize = () => {
      Object.assign(viewer, { width, height });
    };
    resizePdf({ WordControl: control, Resize, getDocumentRenderer: () => viewer });
    return control.m_nZoomValueMin;
  };
  // Hochkant begrenzt die Breite: (360 - 40) / 800; quer die Höhe: (520 - 40) / 1000.
  expect(smallestIn(360, 780)).toBe(40);
  expect(smallestIn(1200, 520)).toBe(48);
});

/** Wie `resize` in pdf/src/viewer.js am Handy: Die Stelle rückt um die halbe Änderung der Höhe weiter. */
const phoneWith = (height: number, { scrollY = 200, documentHeight = 3842 } = {}) => {
  const viewer = Object.assign(viewerIn(412, height), {
    zoom: 0.465,
    scrollY,
    scrollMaxY: documentHeight - height,
    m_oScrollVerApi: {
      scrollToY: (y: number) => {
        viewer.scrollY = y;
      },
    },
  });
  const to = (next: { height: number; zoom?: number }) => {
    const moved = viewer.scrollY + (viewer.height - next.height) / 2;
    Object.assign(viewer, next, { scrollMaxY: documentHeight - next.height });
    viewer.scrollY = Math.min(moved, viewer.scrollMaxY);
  };
  return { viewer, to };
};

it("keeps the place when only the room above changes, as with the tools on a phone", () => {
  const { viewer, to } = phoneWith(761);
  const control = { m_nZoomValueMin: 5 };
  const resize = (next: { height: number; zoom?: number }, keepPlace?: boolean) =>
    resizePdf(
      { WordControl: control, Resize: () => to(next), getDocumentRenderer: () => viewer },
      { keepPlace },
    );
  resize({ height: 549 }, true);
  expect(viewer.scrollY).toBe(200);
  // Dreht jemand das Gerät, rechnet die Engine selbst, ebenso bei einem neuen Zoom.
  resize({ height: 349 });
  expect(viewer.scrollY).toBe(300);
  resize({ height: 549, zoom: 1 }, true);
  expect(viewer.scrollY).toBe(200);
});

it("ends at the last page when the room grows at the end of the PDF", () => {
  // `scrollToY` begrenzt nicht selbst; darunter stünde ein leerer Streifen.
  const { viewer, to } = phoneWith(549, { scrollY: 3293 });
  resizePdf(
    {
      WordControl: { m_nZoomValueMin: 5 },
      Resize: () => to({ height: 761 }),
      getDocumentRenderer: () => viewer,
    },
    { keepPlace: true },
  );
  expect(viewer.scrollY).toBe(3081);
});
