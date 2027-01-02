import { expect, it } from "vitest";
import { keepMissed, takeMissed } from "./missed-failures";

const failure = (text: string) => ({ look: "error", text }) as const;

it("gives out what failed once, the oldest first", () => {
  keepMissed("anna", failure("Eins"));
  keepMissed("anna", failure("Zwei"));
  expect(takeMissed("anna").map(({ text }) => text)).toEqual(["Eins", "Zwei"]);
  expect(takeMissed("anna")).toEqual([]);
});

it("tells nobody else who signs in afterwards, and forgets it then", () => {
  keepMissed("anna", failure("Annas Datei"));
  expect(takeMissed("ben")).toEqual([]);
  expect(takeMissed("anna")).toEqual([]);
});
