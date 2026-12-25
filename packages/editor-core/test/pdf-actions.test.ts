import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { finishFailedActions, pdfLinkOpens, resetKnownFields } from "../src/pdf-actions";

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

  it("leaves an action alone that worked", () => {
    expect(run(() => "done")).toEqual({ result: "done", steps: [] });
  });

  it("hides no error that comes when its turn is already over", () => {
    expect(() => run(fail, { inProgress: false })).toThrow(TypeError);
    expect(() => run(fail, { current: false })).toThrow(TypeError);
  });
});

describe("resetKnownFields", () => {
  /** Setzt diese Felder zurück; im PDF gibt es „ort“ und „name“. */
  const reset = (names: string[], allExcept = false) => {
    const steps: unknown[] = [];
    const prototype = {
      ResetForms: (...args: unknown[]) => steps.push(args),
      GetField: (name: string) => (["ort", "name"].includes(name) ? {} : null),
      GetActionsQueue: () => ({ Continue: () => steps.push("continue") }),
    };
    resetKnownFields({ AscPDF: { CPDFDoc: { prototype } } } as never);
    prototype.ResetForms(names, allExcept);
    return steps;
  };

  it("resets the fields that are there and leaves out the others", () => {
    expect(reset(["ort", "fehlt", "name"])).toEqual([[["ort", "name"], false]]);
  });

  it("goes on when none of them is there, instead of resetting all", () => {
    expect(reset(["fehlt"])).toEqual(["continue"]);
  });

  it("leaves „all“ and „all except“ to the engine", () => {
    expect(reset([])).toEqual([[[], false]]);
    expect(reset(["fehlt"], true)).toEqual([[["fehlt"], true]]);
  });
});

describe("pdfLinkOpens", () => {
  type Click = (url: string, open: () => void, decline: () => void) => void;

  const MOUSE_UP = 0;
  const MOUSE_DOWN = 1;
  const MOUSE_ENTER = 2;
  const RIGHT = 2;

  /**
   * Fragt wie die Engine nach einer Adresse und sagt, was gemeldet wurde und was sie zur Antwort bekam;
   * ohne `trigger` läuft keine Aktion.
   */
  const click = ({
    listener,
    trigger,
    button = 0,
    url = "https://example.org/",
  }: {
    listener?: (url: string) => void;
    trigger?: number;
    button?: number;
    url?: string;
  } = {}) => {
    const steps: string[] = [];
    let onClick: Click = () => {};
    const api = {
      asc_registerCallback: (_name: string, callback: Click) => {
        onClick = callback;
      },
      getPDFDoc: () => ({
        GetActionsQueue: () => ({
          IsInProgress: () => trigger !== undefined,
          curAction: { GetTriggerType: () => trigger },
        }),
      }),
    };
    const win = {
      AscCommon: { global_mouseEvent: { Button: button }, g_mouse_button_right: RIGHT },
      AscPDF: { PDF_TRIGGERS_TYPES: { MouseUp: MOUSE_UP, MouseDown: MOUSE_DOWN } },
    };
    const onLinkOpen = pdfLinkOpens(win as never, api as never);
    onLinkOpen((url) => steps.push(url));
    if (listener) onLinkOpen(listener);
    const press = () =>
      onClick(
        url,
        () => steps.push("open"),
        () => steps.push("decline"),
      );
    return { press, steps };
  };

  it("reports the address and never lets the engine open it", () => {
    for (const trigger of [undefined, MOUSE_UP, MOUSE_DOWN]) {
      const { press, steps } = click(trigger === undefined ? {} : { trigger });
      press();
      expect(steps).toEqual(["https://example.org/", "decline"]);
    }
  });

  it("reports nothing without a click, such as the mouse passing over a button", () => {
    const { press, steps } = click({ trigger: MOUSE_ENTER });
    press();
    expect(steps).toEqual(["decline"]);
  });

  it("reports nothing for the right button, which opens the context menu", () => {
    for (const trigger of [MOUSE_UP, MOUSE_DOWN]) {
      const { press, steps } = click({ trigger, button: RIGHT });
      press();
      expect(steps).toEqual(["decline"]);
    }
  });

  it("reports no address that is not valid", () => {
    for (const url of ["https://", "http://%zz", ""]) {
      const { press, steps } = click({ trigger: MOUSE_UP, url });
      press();
      expect(steps).toEqual(["decline"]);
    }
  });

  it("answers the engine even when opening fails", () => {
    const { press, steps } = click({
      listener: () => {
        throw new Error("blocked");
      },
    });
    expect(press).toThrow("blocked");
    expect(steps).toEqual(["https://example.org/", "decline"]);
  });
});
