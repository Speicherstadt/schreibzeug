import { act, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentFocusProvider, useClickFocus, useDocumentFocus, useReturnFocus } from "./return-focus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
const opener = document.createElement("button");
let root: Root;

const Editor = ({ focus }: { focus: (() => void) | null }) => {
  useDocumentFocus(focus);
  return null;
};

/** Nimmt sich den Fokus beim Öffnen und verschwindet damit wieder, wie die Suchleiste. */
const Field = () => {
  const ref = useRef<HTMLInputElement>(null);
  useEffect(() => ref.current?.focus(), []);
  return <input ref={ref} />;
};
const Over = ({ open }: { open: boolean }) => {
  useReturnFocus(open);
  return open ? <Field /> : null;
};

/** Rendert und wartet, bis der Fokus zurück ist: Er kommt erst nach dem Klick, der etwas schloss. */
const show = async (open: boolean, focusDocument?: (() => void) | null) => {
  await act(async () =>
    root.render(
      <DocumentFocusProvider>
        {focusDocument !== undefined && <Editor focus={focusDocument} />}
        <Over open={open} />
      </DocumentFocusProvider>,
    ),
  );
  await act(() => new Promise<void>((resolve) => setTimeout(resolve)));
};

/** happy-dom unterscheidet Maus und Tastatur nicht: der Knopf wie nach einem Mausklick. */
const clickWithMouse = () => {
  const matches = opener.matches.bind(opener);
  vi.spyOn(opener, "matches").mockImplementation(
    (selector) => selector !== ":focus-visible" && matches(selector),
  );
  opener.focus();
};

/** Wie der Browser nach dem Schließen eines <dialog>: Das Ereignis steigt nicht auf. */
const closeDialog = () => {
  const dialog = document.createElement("dialog");
  document.body.append(dialog);
  dialog.dispatchEvent(new Event("close"));
  dialog.remove();
};

beforeEach(() => {
  document.body.append(host, opener);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  opener.remove();
  vi.restoreAllMocks();
});

describe("useReturnFocus", () => {
  it("gives the focus to the document when nothing else had it before", async () => {
    const focusDocument = vi.fn();
    await show(false, focusDocument);
    await show(true, focusDocument);
    expect(document.activeElement).toBe(host.querySelector("input"));
    expect(focusDocument).not.toHaveBeenCalled();
    await show(false, focusDocument);
    expect(focusDocument).toHaveBeenCalledTimes(1);
  });

  it("gives it back to the button that had it", async () => {
    const focusDocument = vi.fn();
    await show(false, focusDocument);
    opener.focus();
    await show(true, focusDocument);
    await show(false, focusDocument);
    expect(document.activeElement).toBe(opener);
    expect(focusDocument).not.toHaveBeenCalled();
  });

  it("goes into the document when that button is gone", async () => {
    const focusDocument = vi.fn();
    await show(false, focusDocument);
    opener.focus();
    await show(true, focusDocument);
    opener.remove();
    await show(false, focusDocument);
    expect(focusDocument).toHaveBeenCalledTimes(1);
  });

  it("leaves the focus with whoever took it meanwhile", async () => {
    const focusDocument = vi.fn();
    await show(false, focusDocument);
    await show(true, focusDocument);
    opener.focus();
    await show(false, focusDocument);
    expect(document.activeElement).toBe(opener);
    expect(focusDocument).not.toHaveBeenCalled();
  });

  it("leaves the focus to the browser without an open document, also after one was closed", async () => {
    const focusDocument = vi.fn();
    await show(false, focusDocument);
    opener.focus();
    await show(true);
    await show(false);
    expect(document.activeElement).toBe(document.body);
    expect(focusDocument).not.toHaveBeenCalled();
  });

  it("goes into the document once it is loaded, when a dialog closed before that", async () => {
    const focusDocument = vi.fn();
    await show(false, null);
    closeDialog();
    await show(false, focusDocument);
    expect(focusDocument).toHaveBeenCalledTimes(1);
  });

  it("goes into the document once it is loaded, when a field was left before that", async () => {
    const focusDocument = vi.fn();
    await show(false, null);
    opener.focus();
    opener.blur();
    await show(false, focusDocument);
    expect(focusDocument).toHaveBeenCalledTimes(1);
  });

  it("goes into the document on coming back, when it was loaded while the person was elsewhere", async () => {
    const focusDocument = vi.fn();
    const parent = vi.spyOn(window, "parent", "get").mockReturnValue({} as Window);
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    await show(false, null);
    await show(false, focusDocument);
    expect(focusDocument).not.toHaveBeenCalled();
    hasFocus.mockReturnValue(true);
    window.dispatchEvent(new Event("focus"));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve)));
    expect(focusDocument).toHaveBeenCalledTimes(1);
    // Nur beim ersten Mal, danach gilt, wohin die Person geht.
    window.dispatchEvent(new Event("focus"));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve)));
    expect(focusDocument).toHaveBeenCalledTimes(1);
    parent.mockRestore();
  });

  it("forgets a document that closed before the person came back or just then", async () => {
    const closed = vi.fn();
    vi.spyOn(window, "parent", "get").mockReturnValue({} as Window);
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    await show(false, closed);
    await show(false, null);
    hasFocus.mockReturnValue(true);
    window.dispatchEvent(new Event("focus"));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve)));
    expect(closed).not.toHaveBeenCalled();

    hasFocus.mockReturnValue(false);
    await show(false, closed);
    hasFocus.mockReturnValue(true);
    window.dispatchEvent(new Event("focus"));
    await show(false, null);
    expect(closed).not.toHaveBeenCalled();
  });

  it("waits for no window focus when the person was there while it loaded", async () => {
    const focusDocument = vi.fn();
    await show(false, focusDocument);
    window.dispatchEvent(new Event("focus"));
    await act(() => new Promise<void>((resolve) => setTimeout(resolve)));
    expect(focusDocument).not.toHaveBeenCalled();
  });

  it("leaves the focus on what the person came back to", async () => {
    const focusDocument = vi.fn();
    vi.spyOn(window, "parent", "get").mockReturnValue({} as Window);
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    await show(false, focusDocument);
    hasFocus.mockReturnValue(true);
    // Der Browser meldet das Fenster vor dem Element.
    window.dispatchEvent(new Event("focus"));
    opener.focus();
    await act(() => new Promise<void>((resolve) => setTimeout(resolve)));
    expect(document.activeElement).toBe(opener);
    expect(focusDocument).not.toHaveBeenCalled();
  });

  it("leaves a loaded document alone without a dialog, with the focus elsewhere and on a touch screen", async () => {
    const focusDocument = vi.fn();
    await show(false, null);
    await show(false, focusDocument);
    await show(false, null);
    closeDialog();
    opener.focus();
    await show(false, focusDocument);
    opener.blur();
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) => ({ matches: query === "(pointer: coarse)" }) as MediaQueryList,
    );
    await show(false, null);
    closeDialog();
    await show(false, focusDocument);
    expect(focusDocument).not.toHaveBeenCalled();
  });

  it("leaves a loaded document alone behind another dialog", async () => {
    const focusDocument = vi.fn();
    await show(false, null);
    closeDialog();
    vi.spyOn(document, "querySelector").mockReturnValue(document.createElement("dialog"));
    await show(false, focusDocument);
    expect(focusDocument).not.toHaveBeenCalled();
  });

  it("leaves a loaded document alone while the person is on the host page", async () => {
    const focusDocument = vi.fn();
    vi.spyOn(window, "parent", "get").mockReturnValue({} as Window & typeof globalThis);
    vi.spyOn(document, "hasFocus").mockReturnValue(false);
    await show(false, null);
    closeDialog();
    await show(false, focusDocument);
    expect(focusDocument).not.toHaveBeenCalled();
  });

  it("forgets the closed dialog once the document was loaded", async () => {
    const focusDocument = vi.fn();
    await show(false, null);
    closeDialog();
    await show(false, focusDocument);
    await show(false, null);
    await show(false, focusDocument);
    expect(focusDocument).toHaveBeenCalledTimes(1);
  });

  it("forgets the button once someone went into the document while the search bar stayed open", async () => {
    const focusDocument = vi.fn();
    const frame = document.createElement("iframe");
    document.body.append(frame);
    await show(false, focusDocument);
    opener.focus();
    await show(true, focusDocument);
    frame.focus();
    window.dispatchEvent(new Event("blur"));
    await new Promise((resolve) => setTimeout(resolve));
    host.querySelector("input")?.focus();
    await show(false, focusDocument);
    frame.remove();
    expect(document.activeElement).not.toBe(opener);
    expect(focusDocument).toHaveBeenCalledTimes(1);
  });

  it("leaves it on the button the mouse opened with, once the keyboard closes there", async () => {
    const focusDocument = vi.fn();
    const frame = document.createElement("iframe");
    document.body.append(frame);
    await show(false, focusDocument);
    clickWithMouse();
    await show(true, focusDocument);
    // Die Kommentarspalte bleibt offen, während im Dokument getippt wird; später geht es mit Tab zurück.
    frame.focus();
    window.dispatchEvent(new Event("blur"));
    await new Promise((resolve) => setTimeout(resolve));
    opener.focus();
    await show(false, focusDocument);
    frame.remove();
    expect(document.activeElement).toBe(opener);
    expect(focusDocument).not.toHaveBeenCalled();
  });

  it("does not open the on-screen keyboard on a touch screen, but gives a button its focus back", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) => ({ matches: query === "(pointer: coarse)" }) as MediaQueryList,
    );
    const focusDocument = vi.fn();
    await show(false, focusDocument);
    await show(true, focusDocument);
    await show(false, focusDocument);
    expect(focusDocument).not.toHaveBeenCalled();
    opener.focus();
    await show(true, focusDocument);
    await show(false, focusDocument);
    expect(document.activeElement).toBe(opener);
  });

  it("goes into the document when the button was clicked with the mouse", async () => {
    const focusDocument = vi.fn();
    await show(false, focusDocument);
    clickWithMouse();
    await show(true, focusDocument);
    await show(false, focusDocument);
    expect(document.activeElement).not.toBe(opener);
    expect(focusDocument).toHaveBeenCalledTimes(1);
  });

  it("gives a tapped button the focus back on a touch screen, where the document does not get it", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) => ({ matches: query === "(pointer: coarse)" }) as MediaQueryList,
    );
    const focusDocument = vi.fn();
    await show(false, focusDocument);
    clickWithMouse();
    await show(true, focusDocument);
    await show(false, focusDocument);
    expect(document.activeElement).toBe(opener);
    expect(focusDocument).not.toHaveBeenCalled();
  });

  it("stays with a clicked button inside a dialog that is still open", async () => {
    const focusDocument = vi.fn();
    const dialog = document.createElement("dialog");
    dialog.append(opener);
    document.body.append(dialog);
    await show(false, focusDocument);
    clickWithMouse();
    await show(true, focusDocument);
    await show(false, focusDocument);
    expect(document.activeElement).toBe(opener);
    expect(focusDocument).not.toHaveBeenCalled();
    dialog.remove();
  });
});

const Bar = () => (
  <div {...useClickFocus()}>
    <button type="button">Fett</button>
    <div data-panel>
      <button type="button">Rot</button>
    </div>
  </div>
);

describe("useClickFocus", () => {
  const focusDocument = vi.fn();
  const press = async (name: string, by: "mouse" | "key") => {
    focusDocument.mockClear();
    await act(async () =>
      root.render(
        <DocumentFocusProvider>
          <Editor focus={focusDocument} />
          <Bar />
        </DocumentFocusProvider>,
      ),
    );
    const button = [...host.querySelectorAll("button")].find((found) => found.textContent === name);
    button?.focus();
    button?.dispatchEvent(new MouseEvent("click", { bubbles: true, detail: by === "mouse" ? 1 : 0 }));
    await new Promise((resolve) => setTimeout(resolve));
  };

  it("goes into the document after a click with the mouse, not after a key", async () => {
    await press("Fett", "mouse");
    expect(focusDocument).toHaveBeenCalledTimes(1);
    await press("Fett", "key");
    expect(focusDocument).not.toHaveBeenCalled();
  });

  it("leaves what a button opened alone, and the on-screen keyboard closed", async () => {
    await press("Rot", "mouse");
    expect(focusDocument).not.toHaveBeenCalled();
    vi.spyOn(window, "matchMedia").mockImplementation(
      (query) => ({ matches: query === "(pointer: coarse)" }) as MediaQueryList,
    );
    await press("Fett", "mouse");
    expect(focusDocument).not.toHaveBeenCalled();
  });
});
