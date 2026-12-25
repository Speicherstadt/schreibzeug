// Ein Spec, das selbst Fenster öffnet, nimmt `test` aus e2e/test.ts: Nur das schließt sie wieder
// (docs/development.md). Sonst bleiben sie mit dem Editor darin offen, bis der Speicher knapp wird.
import { readdirSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const e2e = new URL("../e2e/", import.meta.url);

it("jedes E2E-Spec mit eigenen Fenstern importiert `test` aus ./test", () => {
  const opening = readdirSync(e2e)
    .filter((name) => name.endsWith(".spec.ts"))
    .map((name) => ({ name, source: readFileSync(new URL(name, e2e), "utf8") }))
    .filter(({ source }) => /\b(openAs|newContext)\(/.test(source));
  expect(opening).not.toEqual([]);
  const leaving = opening.filter(({ source }) => !/^import \{ test \} from "\.\/test";$/m.test(source));
  expect(leaving.map(({ name }) => name)).toEqual([]);
});
