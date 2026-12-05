import { describe, expect, it } from "vitest";
import { attachZoomGestures, pinchZoom, wheelZoom } from "../src/zoom-gestures";

describe("wheelZoom", () => {
  it("zooms out for a wheel turned towards you and in for the other way", () => {
    expect(wheelZoom(100, 100)).toBeLessThan(100);
    expect(wheelZoom(100, -100)).toBeGreaterThan(100);
  });

  it("keeps the steps proportional and the range of the engine", () => {
    expect(wheelZoom(200, 100) / 200).toBeCloseTo(wheelZoom(100, 100) / 100, 1);
    expect(wheelZoom(500, -100)).toBe(500);
    expect(wheelZoom(25, 100)).toBe(25);
    expect(wheelZoom(100, 100000)).toBe(wheelZoom(100, 200));
  });

  it("counts lines as sixteen pixels", () => {
    expect(wheelZoom(100, 3, 1)).toBe(wheelZoom(100, 48));
  });
});

describe("pinchZoom", () => {
  it("scales the zoom at the start by how far the fingers moved apart", () => {
    expect(pinchZoom(100, 100, 200)).toBe(200);
    expect(pinchZoom(100, 200, 100)).toBe(50);
    expect(pinchZoom(400, 100, 900)).toBe(500);
  });

  it("keeps the zoom when the fingers started at the same point", () => {
    expect(pinchZoom(120, 0, 50)).toBe(120);
  });
});

describe("attachZoomGestures", () => {
  const setup = (zoom: number | null = 100) => {
    const target = new EventTarget();
    const zooms: number[] = [];
    const stop = attachZoomGestures(
      target as unknown as Window,
      { setZoom: (percent) => zooms.push(percent) },
      () => zoom,
    );
    const fire = (type: string, fields: object) => {
      const event = Object.assign(new Event(type, { cancelable: true }), fields);
      target.dispatchEvent(event);
      return event;
    };
    const touches = (...xs: number[]) => xs.map((clientX) => ({ clientX, clientY: 0 }));
    return { zooms, stop, fire, touches };
  };

  it("zooms on Strg+wheel and Cmd+wheel and keeps the browser from zooming the page", () => {
    const { zooms, fire } = setup();
    const ctrl = fire("wheel", { ctrlKey: true, metaKey: false, deltaY: -100, deltaMode: 0 });
    fire("wheel", { ctrlKey: false, metaKey: true, deltaY: 100, deltaMode: 0 });
    expect(ctrl.defaultPrevented).toBe(true);
    expect(zooms).toHaveLength(2);
    expect(zooms[0]).toBeGreaterThan(100);
    expect(zooms[1]).toBeLessThan(100);
  });

  it("leaves the plain wheel to the engine", () => {
    const { zooms, fire } = setup();
    const plain = fire("wheel", { ctrlKey: false, metaKey: false, deltaY: 100, deltaMode: 0 });
    expect(plain.defaultPrevented).toBe(false);
    expect(zooms).toEqual([]);
  });

  it("zooms with two fingers relative to where they started, and takes no part in one finger", () => {
    const { zooms, fire, touches } = setup(100);
    expect(fire("touchstart", { touches: touches(0) }).defaultPrevented).toBe(false);
    expect(fire("touchmove", { touches: touches(0) }).defaultPrevented).toBe(false);
    expect(fire("touchstart", { touches: touches(0, 100) }).defaultPrevented).toBe(true);
    expect(fire("touchmove", { touches: touches(0, 150) }).defaultPrevented).toBe(true);
    expect(zooms).toEqual([150]);
    fire("touchend", { touches: touches(0) });
    expect(fire("touchmove", { touches: touches(0, 300) }).defaultPrevented).toBe(false);
    expect(zooms).toEqual([150]);
  });

  it("starts from 100 % while the engine has not told the zoom", () => {
    const { zooms, fire, touches } = setup(null);
    fire("touchstart", { touches: touches(0, 100) });
    fire("touchmove", { touches: touches(0, 200) });
    expect(zooms).toEqual([200]);
  });

  it("stops listening when removed", () => {
    const { zooms, stop, fire } = setup();
    stop();
    fire("wheel", { ctrlKey: true, metaKey: false, deltaY: -100, deltaMode: 0 });
    expect(zooms).toEqual([]);
  });
});
