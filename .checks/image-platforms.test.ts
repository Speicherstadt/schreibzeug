// Jede Plattform, die das Release veröffentlicht, startet vorher im Boot-Test der CI (#160): ein
// Image für eine Plattform, die nie gelaufen ist, soll nicht auf Docker Hub landen.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type Workflow = {
  jobs: Record<string, { with?: { platforms?: string }; strategy?: { matrix?: { platform?: string[] } } }>;
};

const workflow = (name: string): Workflow =>
  Bun.YAML.parse(readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8")) as Workflow;

const released = (workflow("release.yml").jobs.docker?.with?.platforms ?? "").split(",").map((p) => p.trim());
const booted = workflow("ci.yml").jobs.image?.strategy?.matrix?.platform ?? [];

describe("Plattformen des Images", () => {
  it("das Release veröffentlicht amd64 und arm64", () => {
    expect(released).toEqual(["linux/amd64", "linux/arm64"]);
  });

  it("die CI startet jede veröffentlichte Plattform", () => {
    expect(booted).toEqual(released);
  });
});
