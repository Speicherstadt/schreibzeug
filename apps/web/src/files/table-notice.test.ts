import { apiError } from "@schreibzeug/files-api";
import { describe, expect, it } from "vitest";
import { rememberLost } from "../api/lost";
import { isGone, rowFailure, shortName } from "./table-notice";

const failure = (code: Parameters<typeof apiError>[1]) =>
  Object.assign(new Error(code), { status: 404, error: apiError("not_found", code) });
const NODE = { id: "7", name: "Brief.docx" };
const notice = (code: Parameters<typeof apiError>[1]) =>
  rowFailure(failure(code), NODE, ({ name, reason }) => `${name}: ${reason}`);

describe("a failure of a row", () => {
  it("lets the row go when its entry is gone, also from the trash", () => {
    expect(isGone(failure("not_found"))).toBe(true);
    expect(notice("not_found").stays).toBeUndefined();
    expect(notice("not_in_trash").stays).toBeUndefined();
  });

  it("keeps the row when only the folder it should go into is gone", () => {
    expect(isGone(failure("target_not_found"))).toBe(false);
    expect(notice("target_not_found").stays).toBe("7");
  });

  it("leaves it to the new list whether the row stays when only the answer was lost", () => {
    const say = ({ name, reason }: { name: string; reason: string }) => `${name}: ${reason}`;
    const unsure = ({ name }: { name: string }) => `${name}?`;
    const told = (sent: boolean) => {
      const error = new TypeError("Failed to fetch");
      rememberLost(error, sent);
      return rowFailure(error, NODE, say, unsure);
    };
    expect(told(true)).toEqual({ look: "error", text: "Brief.docx?", about: "7" });
    // Ohne Netz ging nichts hinaus.
    expect(told(false)).toMatchObject({ stays: "7" });
  });
});

describe("a name in a failure", () => {
  it("keeps its beginning and end when it is long", () => {
    expect(shortName("Brief.docx")).toBe("Brief.docx");
    const long = shortName(`${"Protokoll ".repeat(20)}2026.docx`);
    expect(long).toMatch(/^Protokoll .*…/);
    expect(long).toMatch(/2026\.docx$/);
    expect(long.length).toBeLessThanOrEqual(30);
  });

  it("does not cut a character in half", () => {
    expect(shortName("👩‍👩‍👧".repeat(60))).toMatch(/^(👩‍👩‍👧)+…(👩‍👩‍👧)+$/u);
  });
});
