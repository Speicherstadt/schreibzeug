import { createHash } from "node:crypto";
import { appPolicy } from "@schreibzeug/server/security-headers";
import react from "@vitejs/plugin-react";
import { describe, expect, it } from "vitest";
import { FOREIGN_PICTURE, refusals } from "../../e2e/csp-reports";
import { devPolicy } from "./csp-plugin";

/** Die Präambel für React Refresh, wie der Dev-Server sie unter dieser Basis in index.html schreibt. */
const preambleHash = (base: string) =>
  `'sha256-${createHash("sha256").update(react.preambleCode.replace("__BASE__", base)).digest("base64")}'`;

describe("devPolicy", () => {
  it("is the server's policy and allows the React refresh preamble of the dev server, no other", () => {
    expect(devPolicy("/")).toBe(appPolicy({ scriptHashes: [preambleHash("/")] }));
    const scripts = devPolicy("/")
      .split("; ")
      .find((directive) => directive.startsWith("script-src "));
    expect(scripts).not.toMatch(/'unsafe-(inline|eval)'/);
    // Der Dev-Server der Demo schreibt die Präambel mit seiner eigenen Basis.
    expect(devPolicy("/demo/")).toContain(preambleHash("/demo/"));
    expect(devPolicy("/demo/")).not.toContain(preambleHash("/"));
  });

  it("lets only the editors' frames run builder scripts, as the server does", () => {
    expect(devPolicy("/", { builderFrame: true })).toBe(
      appPolicy({ builderFrame: true, scriptHashes: [preambleHash("/")] }),
    );
    expect(devPolicy("/", { builderFrame: true })).toContain("'unsafe-eval'");
  });

  it("lets the site that embeds the app show it in a frame, as the server does", () => {
    expect(devPolicy("/", { embedOrigin: "http://localhost:3300" })).toContain(
      "frame-ancestors 'self' http://localhost:3300",
    );
  });

  it("sends refusals to the dev server only when there is a file to write them to", () => {
    expect(devPolicy("/")).not.toContain("report-uri");
    expect(devPolicy("/", { reports: "/tmp/reports.jsonl" })).toMatch(/; report-uri \/__csp-report$/);
    expect(devPolicy("/demo/", { reports: "/tmp/reports.jsonl" })).toMatch(
      /; report-uri \/demo\/__csp-report$/,
    );
  });
});

describe("refusals", () => {
  it("leaves out only the foreign picture itself, not a script that asks for it", () => {
    const report = (directive: string) =>
      JSON.stringify({
        "csp-report": {
          "effective-directive": directive,
          "blocked-uri": `http://127.0.0.1:9${FOREIGN_PICTURE}`,
        },
      });
    expect(refusals(report("img-src"))).toEqual([]);
    expect(refusals(report("connect-src"))).toHaveLength(1);
  });
});
