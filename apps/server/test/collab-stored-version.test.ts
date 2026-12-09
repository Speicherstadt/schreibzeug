import { describe, expect, it } from "vitest";
import { createHub } from "../src/collab/hub";

/**
 * Welche Version die offene Sitzung einer Datei hält (`storedVersion`): Der Server legt einen
 * Vorgang zum Unterschreiben nur über dieser an (signing/flow.ts). Ohne Sitzung gibt es keine.
 */
describe("the version an open session holds", () => {
  it("is its start or its own save, never one from outside, and none once it ends", async () => {
    const hub = createHub({ access: async () => ({ version: 3, role: "owner" }) });
    expect(hub.storedVersion("f")).toBeUndefined();
    const anna = (await hub.open("f", { id: "anna", name: "Anna" }, () => {})) as string;
    expect(hub.storedVersion("f")).toBe(3);

    expect(hub.begin("f", { baseVersion: 3, index: 0 })).toBe(true);
    hub.stored("f", 4, { baseVersion: 3, index: 0 });
    expect(hub.storedVersion("f")).toBe(4);
    // Eine Sicherung aus einer anderen Sitzung ist eine Version von außen.
    hub.stored("f", 5, { baseVersion: 1, index: 0 });
    expect(hub.storedVersion("f")).toBe(4);

    hub.close(anna);
    expect(hub.session("f")).toBeUndefined();
    expect(hub.storedVersion("f")).toBeUndefined();
  });
});
