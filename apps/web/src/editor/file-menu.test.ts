import { describe, expect, it } from "vitest";
import { fileMenu } from "./file-menu";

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
