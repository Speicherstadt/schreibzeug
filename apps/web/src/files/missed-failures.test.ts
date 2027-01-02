import { expect, it } from "vitest";
import { keepMissed, takeMissed } from "./missed-failures";

const failure = (text: string) => ({ look: "error", text }) as const;

it("gives out what failed once each, the oldest first", () => {
  keepMissed("anna", failure("Eins"));
  keepMissed("anna", failure("Zwei"));
  expect(takeMissed("anna")?.text).toBe("Eins");
  expect(takeMissed("anna")?.text).toBe("Zwei");
  expect(takeMissed("anna")).toBeUndefined();
});

it("tells nobody else who signs in afterwards, and forgets it then", () => {
  keepMissed("anna", failure("Annas Datei"));
  expect(takeMissed("ben")).toBeUndefined();
  expect(takeMissed("anna")).toBeUndefined();
});
