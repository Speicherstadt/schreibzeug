// Docker Compose gibt dem Server nur, was unter `environment` steht: Eine Einstellung in deploy/.env allein bleibt
// ohne Meldung wirkungslos (#649).
import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { readConfig } from "../apps/server/src/config";

const read = (path: string) => readFileSync(new URL(`../deploy/${path}`, import.meta.url), "utf8");
const composeText = read("compose.yaml");
const compose = Bun.YAML.parse(composeText) as {
  services: { schreibzeug: { environment: Record<string, string>; volumes: string[] } };
};
const { environment, volumes } = compose.services.schreibzeug;

const PASSED_ON = [
  "SCHREIBZEUG_TRASH_DAYS",
  "SCHREIBZEUG_SIGNING_P12",
  "SCHREIBZEUG_SIGNING_PASSWORD",
  "SCHREIBZEUG_TSA_URL",
  "SCHREIBZEUG_SIGNING_LOG_IP",
  "SCHREIBZEUG_SMTP_URL",
  "SCHREIBZEUG_SMTP_PASSWORD",
  "SCHREIBZEUG_SMTP_FROM",
];

it.each(PASSED_ON)("compose.yaml passes %s on, empty when it is not set", (name) => {
  expect(environment[name]).toBe(`\${${name}:-}`);
});

it("every setting in .env.example is used in compose.yaml", () => {
  const names = [...read(".env.example").matchAll(/^#?([A-Z][A-Z0-9_]*)=/gm)].map(([, name]) => name);
  expect(names).toEqual(expect.arrayContaining(PASSED_ON));
  expect(names.filter((name) => !composeText.includes(`\${${name}`))).toEqual([]);
});

it("the server starts with its defaults when none of them is set", () => {
  const empty = Object.fromEntries(PASSED_ON.map((name) => [name, ""]));
  expect(readConfig(empty)).toEqual(readConfig({}));
  // Eine Datei, die es nicht gibt, legte Docker als Ordner an: Eingebunden wird sie erst, wenn jemand sie einträgt.
  expect(volumes).toEqual(["schreibzeug-data:/data"]);
});
