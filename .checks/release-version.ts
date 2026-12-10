// Hält CHANGELOG.md und deploy/.env.example bei der Version, die veröffentlicht wird (#155). Vor
// „Bump version“ benennt ein Pull Request „Unreleased“ in die neue Version um und setzt sie in
// .env.example; deshalb darf beides der package.json eine Version voraus sein. Ein Release
// Candidate braucht keinen eigenen Abschnitt: .env.example nennt nur fertige Versionen.
import { readFileSync } from "node:fs";

export type ReleaseFiles = { changelog: string; envExample: string; version: string };

const versionHeadings = (changelog: string) =>
  [...changelog.matchAll(/^## (\d+\.\d+\.\d+) – /gm)].map((match) => match[1]);

export const releaseVersionErrors = ({ changelog, envExample, version }: ReleaseFiles): string[] => {
  const headings = versionHeadings(changelog);
  const newest = headings[0];
  const pinned = envExample.match(/^SCHREIBZEUG_VERSION=(.*)$/m)?.[1];
  const errors: string[] = [];
  if (!version.includes("-") && !headings.includes(version)) {
    errors.push(`CHANGELOG.md: no section “## ${version} – <date>” for the version in package.json`);
  }
  if (!pinned || pinned !== newest) {
    errors.push(
      `deploy/.env.example: SCHREIBZEUG_VERSION=${pinned ?? "(missing)"}, the newest version in CHANGELOG.md is ${newest ?? "(missing)"}`,
    );
  }
  return errors;
};

if (import.meta.main) {
  const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  const errors = releaseVersionErrors({
    changelog: read("CHANGELOG.md"),
    envExample: read("deploy/.env.example"),
    version: JSON.parse(read("package.json")).version,
  });
  for (const error of errors) console.error(error);
  if (errors.length) process.exit(1);
}
