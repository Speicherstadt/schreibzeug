// Jede Plattform, die das Release veröffentlicht, startet vorher im Boot-Test der CI (#160): ein
// Image für eine Plattform, die nie gelaufen ist, soll nicht auf Docker Hub landen.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

type Workflow = {
  jobs: Record<
    string,
    {
      with?: { platforms?: string; "native-runners"?: boolean };
      strategy?: { matrix?: { platform?: string[] } };
    }
  >;
};

const workflow = (name: string): Workflow =>
  Bun.YAML.parse(readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8")) as Workflow;

const docker = workflow("release.yml").jobs.docker?.with;
const released = (docker?.platforms ?? "").split(",").map((p) => p.trim());
const dockerfile = readFileSync(new URL("../docker/Dockerfile", import.meta.url), "utf8");
const booted = workflow("ci.yml").jobs.image?.strategy?.matrix?.platform ?? [];

describe("Plattformen des Images", () => {
  it("das Release veröffentlicht amd64 und arm64", () => {
    expect(released).toEqual(["linux/amd64", "linux/arm64"]);
  });

  it("die CI startet jede veröffentlichte Plattform", () => {
    expect(booted).toEqual(released);
  });

  // Die Build-Stufe ist auf amd64 festgelegt (allfontsgen); auf dem ARM-Runner hätte sie keine
  // Emulation und bräche erst beim Release ab, nie in der CI.
  it("das Release baut arm64 unter QEMU, solange die Build-Stufe auf amd64 festliegt", () => {
    expect(dockerfile).toMatch(/^FROM --platform=linux\/amd64 \S+ AS build$/m);
    expect(docker?.["native-runners"]).toBe(false);
  });
});
