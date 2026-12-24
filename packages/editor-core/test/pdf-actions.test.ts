import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { finishFailedActions, pdfLinkOpens } from "../src/pdf-actions";

describe("finishFailedActions", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Führt eine Aktion „Zurücksetzen“ aus; `run` sagt, was sie in der Engine tut. */
  const run = (run: () => unknown, { inProgress = true, current = true } = {}) => {
    const steps: string[] = [];
    const prototype = { Do: run };
    const action = Object.create(prototype);
    const queue = {
      curAction: current ? action : null,
      IsInProgress: () => inProgress,
      Continue: () => steps.push("continue"),
    };
    const api = { getPDFDoc: () => ({ GetActionsQueue: () => queue }) };
    finishFailedActions({ AscPDF: { CActionReset: { prototype } } } as never, api as never);
    return { result: action.Do(), steps };
  };
  const fail = () => {
    throw new TypeError("Cannot read properties of null");
  };

  it("goes on after an action that failed", () => {
    expect(run(fail)).toEqual({ result: undefined, steps: ["continue"] });
  });

  it("leaves an action alone that worked, or whose turn is already over", () => {
    expect(run(() => "done")).toEqual({ result: "done", steps: [] });
    expect(run(fail, { inProgress: false }).steps).toEqual([]);
    expect(run(fail, { current: false }).steps).toEqual([]);
  });
});

describe("pdfLinkOpens", () => {
  type Click = (url: string, open: () => void, decline: () => void) => void;

  /** Klickt auf einen Link und sagt, was gemeldet wurde und was die Engine zur Antwort bekam. */
  const click = (listener?: (url: string) => void) => {
    const steps: string[] = [];
    let onClick: Click = () => {};
    const api = {
      asc_registerCallback: (_name: string, callback: Click) => {
        onClick = callback;
      },
    };
    const onLinkOpen = pdfLinkOpens(api as never);
    onLinkOpen((url) => steps.push(url));
    if (listener) onLinkOpen(listener);
    const press = () =>
      onClick(
        "https://example.org/",
        () => steps.push("open"),
        () => steps.push("decline"),
      );
    return { press, steps };
  };

  it("reports the address and never lets the engine open it", () => {
    const { press, steps } = click();
    press();
    expect(steps).toEqual(["https://example.org/", "decline"]);
  });

  it("answers the engine even when opening fails", () => {
    const { press, steps } = click(() => {
      throw new Error("blocked");
    });
    expect(press).toThrow("blocked");
    expect(steps).toEqual(["https://example.org/", "decline"]);
  });
});
