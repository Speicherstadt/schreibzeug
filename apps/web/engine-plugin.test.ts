import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { appPolicy } from "@schreibzeug/server/security-headers";
import { describe, expect, it } from "vitest";
import { engineId, enginePolicies, resolveEnginePath, underBase, withoutEngineId } from "./engine-plugin";

const root = "/srv/engine";

describe("resolveEnginePath", () => {
  it("maps a request into the engine folder", () => {
    expect(resolveEnginePath(root, "/sdkjs/word/sdk-all-min.js")).toBe(
      join(root, "sdkjs/word/sdk-all-min.js"),
    );
  });

  it("ignores the query string", () => {
    expect(resolveEnginePath(root, "/fonts/001?v=2")).toBe(join(root, "fonts/001"));
  });

  it("refuses paths that leave the engine folder", () => {
    expect(resolveEnginePath(root, "/../../etc/passwd")).toBeNull();
    expect(resolveEnginePath(root, "/%2e%2e/%2e%2e/etc/passwd")).toBeNull();
  });
});

describe("engineId", () => {
  it("names the engine by the stamp engine:prepare wrote, and 'dev' before it ran", () => {
    const dist = mkdtempSync(join(tmpdir(), "schreibzeug-engine-"));
    try {
      expect(engineId(dist)).toBe("dev");
      writeFileSync(join(dist, ".version"), "1d401c83dd0cd4c66bbf2884d8d6f516");
      expect(engineId(dist)).toMatch(/^[0-9a-f]{12}$/);
      writeFileSync(join(dist, ".version"), "77777777777777777777777777777777");
      expect(engineId(dist)).not.toBe(engineId(dist, "same stamp, other headers"));
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  // Browser behalten jede Datei unter /engine/<id>/ samt Headern ein Jahr (apps/server src/web.ts
  // cacheControlOf): Eine Frame-Seite aus dem Cache bringt ihre alte Policy mit. Ändert sich die
  // Policy der Frames, braucht die Engine einen neuen Namen.
  it("names the engine anew when the policy of its frames changes", () => {
    const dist = mkdtempSync(join(tmpdir(), "schreibzeug-engine-"));
    try {
      writeFileSync(join(dist, ".version"), "1d401c83dd0cd4c66bbf2884d8d6f516");
      expect(engineId(dist, "frame-ancestors 'self'")).not.toBe(engineId(dist, appPolicy()));
      expect(engineId(dist)).toBe(engineId(dist, enginePolicies()));
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });
});

describe("withoutEngineId", () => {
  it("takes paths with the engine's name in front and without", () => {
    expect(withoutEngineId("/1d401c83dd0c/sdkjs/word/sdk-all.js", "1d401c83dd0c")).toBe(
      "/sdkjs/word/sdk-all.js",
    );
    expect(withoutEngineId("/frame/editor/pdf/main/index.html", "1d401c83dd0c")).toBe(
      "/frame/editor/pdf/main/index.html",
    );
  });
});

describe("underBase", () => {
  it("puts a path of the app under Vite's base, as the demo on GitHub Pages is served", () => {
    expect(underBase("/", "/engine/1d401c83dd0c")).toBe("/engine/1d401c83dd0c");
    expect(underBase(undefined, "/engine")).toBe("/engine");
    expect(underBase("/demo/", "/engine/1d401c83dd0c")).toBe("/demo/engine/1d401c83dd0c");
  });
});
