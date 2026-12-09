import { describe, expect, it } from "vitest";
import { releaseVersionErrors } from "./release-version";

const changelog = (...versions: string[]) =>
  ["# Changelog", "", "## Unreleased", "", ...versions.map((v) => `## ${v} – 2026-12-07\n\n- x\n`)].join(
    "\n",
  );
const env = (version: string) => `# comment\nSCHREIBZEUG_VERSION=${version}\n#SCHREIBZEUG_OPEN_SIGNUP=true\n`;

describe("releaseVersionErrors", () => {
  it("accepts changelog, .env.example and package.json at the same version", () => {
    expect(
      releaseVersionErrors({
        changelog: changelog("0.1.32", "0.1.31"),
        envExample: env("0.1.32"),
        version: "0.1.32",
      }),
    ).toEqual([]);
  });

  it("accepts a release prepared before the bump: changelog and .env.example one version ahead", () => {
    expect(
      releaseVersionErrors({
        changelog: changelog("0.1.33", "0.1.32"),
        envExample: env("0.1.33"),
        version: "0.1.32",
      }),
    ).toEqual([]);
  });

  it("refuses a .env.example behind the newest version in the changelog", () => {
    expect(
      releaseVersionErrors({
        changelog: changelog("0.1.32", "0.1.8"),
        envExample: env("0.1.8"),
        version: "0.1.32",
      }),
    ).toEqual([
      "deploy/.env.example: SCHREIBZEUG_VERSION=0.1.8, the newest version in CHANGELOG.md is 0.1.32",
    ]);
  });

  it("refuses a released version without its section in the changelog", () => {
    expect(
      releaseVersionErrors({ changelog: changelog("0.1.32"), envExample: env("0.1.32"), version: "0.1.33" }),
    ).toEqual(["CHANGELOG.md: no section “## 0.1.33 – <date>” for the version in package.json"]);
  });

  it("asks no section for a release candidate", () => {
    expect(
      releaseVersionErrors({
        changelog: changelog("0.1.32"),
        envExample: env("0.1.32"),
        version: "0.2.0-rc.1",
      }),
    ).toEqual([]);
  });

  it("refuses files without a version", () => {
    expect(
      releaseVersionErrors({
        changelog: "# Changelog\n\n## Unreleased\n",
        envExample: "# nothing\n",
        version: "0.1.32",
      }),
    ).toEqual([
      "CHANGELOG.md: no section “## 0.1.32 – <date>” for the version in package.json",
      "deploy/.env.example: SCHREIBZEUG_VERSION=(missing), the newest version in CHANGELOG.md is (missing)",
    ]);
  });
});
