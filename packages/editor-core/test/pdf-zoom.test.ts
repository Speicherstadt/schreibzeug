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

it("lets zooming out end at the width of the page, whatever the zoom was in less room", () => {
  const viewer = viewerIn(360, 780);
  // Der kleinste Zoom aus einem schmaleren Rahmen.
  const control = { m_nZoomValueMin: 5 };
  viewer.width = 40;
  const Resize = () => {
    viewer.width = 360;
  };
  resizePdf({ WordControl: control, Resize, getDocumentRenderer: () => viewer });
  // (360 - 40) / 800
  expect(control.m_nZoomValueMin).toBe(40);
});
