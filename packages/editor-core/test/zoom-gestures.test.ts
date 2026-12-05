import { describe, expect, it } from "vitest";
import { attachZoomGestures, wheelZoom } from "../src/zoom-gestures";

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

describe("attachZoomGestures", () => {
  const setup = (zoom: number | null = 100) => {
    const target = new EventTarget();
    const zooms: number[] = [];
    let shown = zoom;
    const view = { setZoom: (percent: number) => zooms.push(percent), zoomIn: () => {}, zoomOut: () => {} };
    const stop = attachZoomGestures(target as unknown as Window, view, () => shown);
    const fire = (type: string, fields: object) => {
      const event = Object.assign(new Event(type, { cancelable: true }), fields);
      target.dispatchEvent(event);
      return event;
    };
    const wheel = (deltaY: number) => fire("wheel", { ctrlKey: true, metaKey: false, deltaY, deltaMode: 0 });
    return { zooms, view, stop, fire, wheel, show: (value: number) => (shown = value) };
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

  it("starts the wheel again from the shown zoom after a command from outside, even at the same rounded value", () => {
    const { zooms, view, wheel, show } = setup(100);
    wheel(-30);
    show(Math.round(zooms.at(-1) as number));
    expect(zooms.at(-1)).not.toBe(100);
    view.setZoom(100);
    show(100);
    wheel(-30);
    expect(zooms.at(-1)).toBe(wheelZoom(100, -30));
    view.zoomIn();
    wheel(-30);
    expect(zooms.at(-1)).toBe(wheelZoom(100, -30));
  });

  it("keeps the memory but does not set the engine's zoom again while the step rounds to the shown one", () => {
    const { zooms, wheel, show } = setup(100);
    wheel(-1);
    expect(zooms).toEqual([]);
    for (let step = 0; step < 20; step++) wheel(-1);
    expect(zooms.length).toBeGreaterThan(0);
    expect(Math.round(zooms[0] as number)).not.toBe(100);
    show(Math.round(zooms.at(-1) as number));
  });

  it("keeps Safari's gesture events from zooming the page of the frame", () => {
    const { fire } = setup(100);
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
