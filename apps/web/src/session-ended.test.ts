import { describe, expect, it } from "vitest";
import { retryQuery } from "./session-ended";

const failure = (status: number) =>
  Object.assign(new Error("abgelehnt"), { status, error: { kind: "internal", message: "abgelehnt" } });

describe("retryQuery", () => {
  it("does not ask again without a session: the answer would stay the same", () => {
    expect(retryQuery(0, failure(401))).toBe(false);
  });

  it("tries everything else three times more, as TanStack Query does by default", () => {
    for (const error of [failure(500), failure(403), new TypeError("Failed to fetch")]) {
      expect([0, 1, 2, 3].map((failures) => retryQuery(failures, error))).toEqual([true, true, true, false]);
    }
  });
});
