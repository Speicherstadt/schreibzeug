// Der Job env-example in bump.yml pusht nach jedem fertigen Release auf den Branch (#198) und läuft
// erst dann. Deshalb läuft sein Schritt hier gegen ein Wegwerf-Repository mit eigenem Remote.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

type Job = { if?: string; steps: { run?: string }[] };

const bump = Bun.YAML.parse(
  readFileSync(new URL("../.github/workflows/bump.yml", import.meta.url), "utf8"),
) as {
  jobs: Record<string, Job>;
};
const job = bump.jobs["env-example"];
const script = job?.steps.find((step) => step.run)?.run ?? "";

const envExample = (line: string): string =>
  `ACME_EMAIL=admin@example.org\n${line}\n#SCHREIBZEUG_OPEN_SIGNUP=true\n`;

// Ohne die Git-Einstellungen des Rechners (Signieren, Hooks, Zeilenenden)
const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };

const git = (cwd: string, ...args: string[]): string => {
  const result = Bun.spawnSync(
    ["git", "-c", "user.name=Test", "-c", "user.email=test@example.org", ...args],
    {
      cwd,
      env: gitEnv,
    },
  );
  if (!result.success) throw new Error(result.stderr.toString());
  return result.stdout.toString();
};

const root = mkdtempSync(join(tmpdir(), "bump-env-example-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

// Führt den Schritt aus wie Actions (bash -e) und liest, was danach auf dem Remote steht
const runStep = (line: string, version: string) => {
  const dir = mkdtempSync(join(root, "lauf-"));
  const remote = join(dir, "remote.git");
  const repo = join(dir, "repo");
  git(dir, "init", "--quiet", "--bare", "-b", "main", remote);
  git(dir, "clone", "--quiet", remote, repo);
  mkdirSync(join(repo, "deploy"));
  writeFileSync(join(repo, "deploy", ".env.example"), envExample(line));
  git(repo, "add", "deploy/.env.example");
  git(repo, "commit", "--quiet", "-m", "Release");
  git(repo, "push", "--quiet", "origin", "HEAD:main");
  const step = Bun.spawnSync(["bash", "-e", "-c", script], {
    cwd: repo,
    env: { ...gitEnv, VERSION: version, GITHUB_REF: "refs/heads/main" },
  });
  return {
    ok: step.success,
    content: git(remote, "show", "main:deploy/.env.example"),
    commits: git(remote, "log", "--format=%s", "main").trim().split("\n"),
  };
};

// Der Schritt läuft auf ubuntu-latest: Er braucht bash, und das sed von macOS kennt `-i` ohne Endung nicht.
// Mehr Zeit als üblich: Jeder Fall startet ein Dutzend Prozesse, unter Windows sind das Sekunden.
const cannotRunStep = process.platform === "darwin" || !Bun.which("bash");

describe.skipIf(cannotRunStep)("Bump version: deploy/.env.example", { timeout: 60_000 }, () => {
  // 0.1.9 → 0.1.10: als Text verglichen wäre 0.1.10 die ältere Version
  it("setzt die neue Version in einem eigenen Commit und pusht ihn", () => {
    expect(runStep("SCHREIBZEUG_VERSION=0.1.9", "0.1.10")).toEqual({
      ok: true,
      content: envExample("SCHREIBZEUG_VERSION=0.1.10"),
      commits: ["Release v0.1.10: deploy/.env.example", "Release"],
    });
  });

  it.each([
    ["eine ältere (neu gestarteter Job eines früheren Laufs)", "0.1.40"],
    ["dieselbe (neu gestarteter Job)", "0.1.41"],
  ])("ändert nichts, wenn die Version %s ist", (_, version) => {
    expect(runStep("SCHREIBZEUG_VERSION=0.1.41", version)).toEqual({
      ok: true,
      content: envExample("SCHREIBZEUG_VERSION=0.1.41"),
      commits: ["Release"],
    });
  });

  it("schlägt fehl, wenn die Zeile fehlt", () => {
    expect(runStep("IMAGE_TAG=0.1.40", "0.1.41")).toEqual({
      ok: false,
      content: envExample("IMAGE_TAG=0.1.40"),
      commits: ["Release"],
    });
  });
});

// Die Bedingung des Jobs ist zugleich gültiges JavaScript. Ein Release Candidate hat einen
// Bindestrich in der Version (SemVer 2.0.0, Abschnitt 9).
describe("Bump version: wann deploy/.env.example mitzieht", () => {
  const condition = job?.if?.replace(/^\$\{\{|\}\}$/g, "") ?? "true";
  const runs = (version: string): boolean =>
    new Function("needs", "contains", `return ${condition};`)(
      { bump: { outputs: { version } } },
      (text: string, part: string) => text.includes(part),
    );

  it("nach einer fertigen Version, nicht nach einem Release Candidate", () => {
    expect([runs("0.2.0"), runs("0.2.0-rc.1")]).toEqual([true, false]);
  });
});
