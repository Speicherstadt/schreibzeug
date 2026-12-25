import { expect, it, vi } from "vitest";
import { type SlideThumbnails, skipThumbnailsWithoutRoom } from "../src/slide-thumbnails";

const place = (width: number, height = 60) => ({ left: 34, right: 34 + width, top: 10, bottom: 10 + height });

const drawsWith = (pages: SlideThumbnails["m_arrPages"], first = 0, last = pages.length - 1) => {
  const draw = vi.fn();
  const thumbnails = { m_arrPages: pages, m_lDrawingFirst: first, m_lDrawingEnd: last, onCheckUpdate: draw };
  skipThumbnailsWithoutRoom(thumbnails);
  thumbnails.onCheckUpdate();
  return draw.mock.calls.length === 1;
};

it("draws thumbnails with room, and leaves it to the engine when none is in view", () => {
  expect(drawsWith([place(100), place(100)])).toBe(true);
  expect(drawsWith([place(-43)], -1, -1)).toBe(true);
});

it("draws none without width or height", () => {
  expect(drawsWith([place(-43), place(-43)])).toBe(false);
  expect(drawsWith([place(0)])).toBe(false);
  expect(drawsWith([place(100, 0)])).toBe(false);
});

it("asks only for the thumbnails in view", () => {
  expect(drawsWith([place(-43), place(100)], 1, 1)).toBe(true);
});
