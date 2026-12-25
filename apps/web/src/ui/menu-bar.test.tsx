import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MenuBar } from "./menu-bar";
import { DocumentFocusProvider, useDocumentFocus } from "./return-focus";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const host = document.createElement("div");
let root: Root;

const Editor = ({ focus }: { focus: (() => void) | null }) => {
  useDocumentFocus(focus);
  return null;
};

const item = (name: string) =>
  [...host.querySelectorAll<HTMLButtonElement>("button")].find((button) =>
    button.textContent?.includes(name),
  ) as HTMLButtonElement;

/** Wählt „Über“ aus „Hilfe“ wie mit der Tastatur: `click()` hat wie Enter `detail` 0. */
const chooseWithKeyboard = async (focusDocument: (() => void) | null, onSelect: () => void) => {
  await act(async () =>
    root.render(
      <DocumentFocusProvider>
        <Editor focus={focusDocument} />
        <MenuBar label="Menü" menus={[{ label: "Hilfe", groups: [[{ label: "Über", onSelect }]] }]} />
      </DocumentFocusProvider>,
    ),
  );
  item("Hilfe").focus();
  await act(async () => item("Hilfe").click());
  item("Über").focus();
  await act(async () => item("Über").click());
  await act(() => new Promise<void>((resolve) => setTimeout(resolve)));
};

beforeEach(() => {
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("an entry chosen with the keyboard", () => {
  it("leads into the open document", async () => {
    const focusDocument = vi.fn();
    await chooseWithKeyboard(focusDocument, () => {});
    expect(focusDocument).toHaveBeenCalledTimes(1);
  });

  it("leads back to the title while no document is open, such as after a failed start", async () => {
    await chooseWithKeyboard(null, () => {});
    expect(document.activeElement).toBe(item("Hilfe"));
  });
});
