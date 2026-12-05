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

  it("counts lines as sixteen pixels and a page as the most one event may do", () => {
    expect(wheelZoom(100, 3, 1)).toBe(wheelZoom(100, 48));
    expect(wheelZoom(100, 1, 2)).toBe(wheelZoom(100, 200));
    expect(wheelZoom(100, -1, 2)).toBe(wheelZoom(100, -200));
  });

  it("does not round, so small trackpad steps add up", () => {
    const step = wheelZoom(100, -1);
    expect(step).toBeGreaterThan(100);
    expect(step).not.toBe(Math.round(step));
  });

  it("keeps the zoom for a delta that is not a number", () => {
    expect(wheelZoom(120, Number.NaN)).toBe(120);
    expect(wheelZoom(Number.NaN, 10)).toBe(100);
  });
});

describe("pinchZoom", () => {
  it("scales the zoom at the start by how far the fingers moved apart", () => {
    expect(pinchZoom(100, 100, 200)).toBe(200);
    expect(pinchZoom(100, 200, 100)).toBe(50);
    expect(pinchZoom(400, 100, 900)).toBe(500);
  });

  it("keeps the zoom when the fingers started at the same point or no finger is a number", () => {
    expect(pinchZoom(120, 0, 50)).toBe(120);
    expect(pinchZoom(120, 100, Number.NaN)).toBe(100);
  });
});

describe("attachZoomGestures", () => {
  const setup = (zoom: number | null = 100, pinch = true) => {
    const target = new EventTarget();
    const zooms: number[] = [];
    let shown = zoom;
    const view = { setZoom: (percent: number) => zooms.push(percent), zoomIn: () => {}, zoomOut: () => {} };
    const stop = attachZoomGestures(target as unknown as Window, view, () => shown, { pinch });
    const fire = (type: string, fields: object) => {
      const event = Object.assign(new Event(type, { cancelable: true }), fields);
      target.dispatchEvent(event);
      return event;
    };
    const touches = (...xs: number[]) => xs.map((clientX) => ({ clientX, clientY: 0 }));
    const wheel = (deltaY: number) => fire("wheel", { ctrlKey: true, metaKey: false, deltaY, deltaMode: 0 });
    return { zooms, view, stop, fire, touches, wheel, show: (value: number) => (shown = value) };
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

  it("adds up trackpad steps that are less than a percent each", () => {
    const { zooms, wheel, show } = setup(100);
    for (let step = 0; step < 20; step++) {
      wheel(-1);
      show(Math.round(zooms.at(-1) as number));
    }
    expect(Math.round(zooms.at(-1) as number)).toBe(104);
  });

  it("starts again from the shown zoom once something else changed it", () => {
    const { zooms, wheel, show } = setup(100);
    wheel(-1);
    show(250);
    wheel(-1);
    expect(zooms.at(-1)).toBeGreaterThan(250);
    expect(zooms.at(-1)).toBeLessThan(251);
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

  it("starts the pinch again from the first move when both fingers began on one point", () => {
    const { zooms, fire, touches } = setup(100);
    fire("touchstart", { touches: touches(10, 10) });
    fire("touchmove", { touches: touches(0, 100) });
    expect(zooms).toEqual([]);
    fire("touchmove", { touches: touches(0, 200) });
    expect(zooms).toEqual([200]);
  });

  it("ends the pinch on touchcancel even when the touch list still names fingers", () => {
    const { zooms, fire, touches } = setup(100);
    fire("touchstart", { touches: touches(0, 100) });
    fire("touchcancel", { touches: touches(0, 100) });
    expect(fire("touchmove", { touches: touches(0, 200) }).defaultPrevented).toBe(false);
    expect(zooms).toEqual([]);
  });

  it("leaves three fingers to the engine and does not resume when one lifts", () => {
    const { zooms, fire, touches } = setup(100);
    fire("touchstart", { touches: touches(0, 100) });
    expect(fire("touchstart", { touches: touches(0, 100, 200) }).defaultPrevented).toBe(false);
    expect(fire("touchmove", { touches: touches(0, 100, 250) }).defaultPrevented).toBe(false);
    fire("touchend", { touches: touches(0, 100) });
    expect(fire("touchmove", { touches: touches(0, 300) }).defaultPrevented).toBe(false);
    expect(zooms).toEqual([]);
  });

  it("does not listen to touches where the engine pinches itself", () => {
    const { zooms, fire, touches } = setup(100, false);
    expect(fire("touchstart", { touches: touches(0, 100) }).defaultPrevented).toBe(false);
    expect(fire("touchmove", { touches: touches(0, 200) }).defaultPrevented).toBe(false);
    expect(zooms).toEqual([]);
  });

  it("starts the wheel again from the shown zoom after a command from outside, even at the same rounded value", () => {
    const { zooms, view, wheel, show } = setup(100);
    wheel(-1);
    show(Math.round(zooms.at(-1) as number));
    expect(zooms.at(-1)).not.toBe(100);
    view.setZoom(100);
    show(100);
    wheel(-1);
    expect(zooms.at(-1)).toBe(wheelZoom(100, -1));
    view.zoomIn();
    wheel(-1);
    expect(zooms.at(-1)).toBe(wheelZoom(100, -1));
  });

  it("starts the wheel again from the shown zoom after a pinch, even at the same rounded value", () => {
    const { zooms, wheel, show, fire, touches } = setup(100);
    wheel(-1);
    show(Math.round(zooms.at(-1) as number));
    fire("touchstart", { touches: touches(0, 100) });
    fire("touchmove", { touches: touches(0, 100) });
    show(100);
    wheel(-1);
    expect(zooms.at(-1)).toBe(wheelZoom(100, -1));
  });

  it("keeps Safari's gesture events from zooming the page of the frame", () => {
    const { fire } = setup(100, false);
    for (const type of ["gesturestart", "gesturechange", "gestureend"])
      expect(fire(type, {}).defaultPrevented).toBe(true);
  });

  it("stops listening when removed, and gives the commands back", () => {
    const { zooms, view, stop, wheel, fire } = setup();
    const wrapped = view.setZoom;
    stop();
    wheel(-100);
    expect(fire("gesturestart", {}).defaultPrevented).toBe(false);
    expect(zooms).toEqual([]);
    expect(view.setZoom).not.toBe(wrapped);
    view.setZoom(50);
    expect(zooms).toEqual([50]);
  });
});
