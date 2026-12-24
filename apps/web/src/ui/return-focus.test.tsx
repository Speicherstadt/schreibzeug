import { act, useEffect, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DocumentFocusProvider, useDocumentFocus, useReturnFocus } from "./return-focus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
const opener = document.createElement("button");
let root: Root;

const Editor = ({ focus }: { focus: () => void }) => {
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

const show = (open: boolean, focusDocument?: () => void) =>
  act(async () =>
    root.render(
      <DocumentFocusProvider>
        {focusDocument && <Editor focus={focusDocument} />}
        <Over open={open} />
      </DocumentFocusProvider>,
    ),
  );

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
});
