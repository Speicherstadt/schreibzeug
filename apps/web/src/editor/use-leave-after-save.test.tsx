import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLeaveAfterSave } from "./use-leave-after-save";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const setSaving: { set: (saving: boolean) => void } = { set: () => {} };

/** Ein Editor, der gerade speichert, bis `setSaving` etwas anderes sagt. */
const Editor = () => {
  const [saving, set] = useState(true);
  setSaving.set = set;
  useLeaveAfterSave(saving);
  return null;
};

describe("useLeaveAfterSave", () => {
  let root: Root;
  const open = async () => {
    const rootRoute = createRootRoute({ component: Outlet });
    const folder = createRoute({ getParentRoute: () => rootRoute, path: "/folder" });
    const edit = createRoute({ getParentRoute: () => rootRoute, path: "/edit", component: Editor });
    const other = createRoute({ getParentRoute: () => rootRoute, path: "/other" });
    const history = createMemoryHistory({ initialEntries: ["/edit"] });
    const router = createRouter({ routeTree: rootRoute.addChildren([folder, other, edit]), history });
    await act(async () => router.load());
    await act(async () => root.render(<RouterProvider router={router} />));
    const leave = () => act(async () => router.history.push("/folder"));
    const openOther = () => act(async () => router.history.push("/other"));
    /** Wie der Wechsel zu einer Kopie (text-page.tsx), der auf das Speichern nicht wartet. */
    const openAtOnce = () =>
      act(async () => router.history.push("/other", undefined, { ignoreBlocker: true }));
    return { leave, open: openOther, openAtOnce, path: () => router.state.location.pathname };
  };

  beforeEach(() => {
    vi.useFakeTimers();
    root = createRoot(document.createElement("div"));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
  });

  it("verlässt den Editor, sobald das Speichern fertig ist", async () => {
    const { leave, path } = await open();
    await leave();
    await act(async () => vi.advanceTimersByTimeAsync(3_000));
    expect(path()).toBe("/edit");
    await act(async () => setSaving.set(false));
    expect(path()).toBe("/folder");
  });

  it("wartet höchstens zehn Sekunden", async () => {
    const { leave, path } = await open();
    await leave();
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(path()).toBe("/folder");
  });

  it("führt nach dem Verlassen nicht noch einmal weg, auch nach einem zweiten Klick", async () => {
    // Der Server antwortet nicht: Der erste Klick geht nach zehn Sekunden durch, der zweite käme drei später.
    const { leave, open: openOther, path } = await open();
    await leave();
    await act(async () => vi.advanceTimersByTimeAsync(3_000));
    await leave();
    await act(async () => vi.advanceTimersByTimeAsync(7_000));
    expect(path()).toBe("/folder");
    await openOther();
    await act(async () => vi.advanceTimersByTimeAsync(3_000));
    expect(path()).toBe("/other");
  });

  it("geht dorthin, wohin zuletzt jemand wollte", async () => {
    const { leave, open: openOther, path } = await open();
    await leave();
    await openOther();
    await act(async () => setSaving.set(false));
    expect(path()).toBe("/other");
  });

  it("führt aus dem nächsten Editor nicht weg, wenn dieser vor dem Speichern zu ihm gewechselt hat", async () => {
    const { leave, openAtOnce, path } = await open();
    await leave();
    await act(async () => vi.advanceTimersByTimeAsync(2_000));
    await openAtOnce();
    expect(path()).toBe("/other");
    await act(async () => vi.advanceTimersByTimeAsync(10_000));
    expect(path()).toBe("/other");
  });
});
