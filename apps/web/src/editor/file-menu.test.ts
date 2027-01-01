import { describe, expect, it } from "vitest";
import { fileMenu, helpMenu, screenReaderSwitch } from "./file-menu";

const labels = (actions: Parameters<typeof fileMenu>[0]) =>
  fileMenu(actions, () => {}, null, true).groups.flatMap((group) => group.map((item) => item.label));

describe("fileMenu", () => {
  it("offers a copy only where there is one to make", () => {
    const base = { onNew: () => {}, onClose: () => {}, onReopen: () => {} };
    expect(labels({ ...base, onCopy: () => {} })).toContain("Kopie erstellen");
    // An older version on screen: a copy would be of the newest, so none is offered.
    expect(labels(base)).not.toContain("Kopie erstellen");
  });
});

describe("helpMenu", () => {
  it("shows the screen reader switch disabled while the document loads", () => {
    const entry = (editor: Parameters<typeof screenReaderSwitch>[0]) =>
      helpMenu(() => {}, screenReaderSwitch(editor, { screenReader: false }))
        .groups.flat()
        .find((item) => item.checked !== undefined);
    expect(entry(null)).toMatchObject({ disabled: true });
    expect(entry({ setScreenReader: () => {} })).toMatchObject({ disabled: false });
  });
});
