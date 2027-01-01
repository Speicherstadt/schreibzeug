import { createHash } from "node:crypto";
import { appendFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { appPolicy, isBuilderFrame } from "@schreibzeug/server/security-headers";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { underBase } from "./engine-plugin";

/** Wohin ein Browser meldet, was die Policy verweigert hat, wenn SCHREIBZEUG_CSP_REPORTS eine Datei nennt. */
export const REPORT_PATH = "/__csp-report";

const sha256 = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

export type DevPolicyOptions = {
  /** Für die Seite eines Editors, in der Builder-Skripte laufen (isBuilderFrame). */
  builderFrame?: boolean | undefined;
  /** Die Seite, die die App in einem Frame zeigt, wie beim Server (SCHREIBZEUG_EMBED_ORIGIN). */
  embedOrigin?: string | undefined;
  /** Die Datei für jede Verweigerung (SCHREIBZEUG_CSP_REPORTS; e2e/csp-reports.ts liest sie). */
  reports?: string | undefined;
};

/**
 * Die Policy des Servers (apps/server/src/security-headers.ts) für den Entwicklungsserver, damit App
 * und E2E-Tests unter denselben Regeln laufen wie in Produktion. Ein Inline-Skript mehr: die Präambel
 * für React Refresh, die der Dev-Server in index.html schreibt (@vitejs/plugin-react, `preambleCode`).
 */
export const devPolicy = (base: string, { embedOrigin, builderFrame, reports }: DevPolicyOptions = {}) => {
  const preamble = react.preambleCode.replace("__BASE__", base);
  const policy = appPolicy({ embedOrigin, builderFrame, scriptHashes: [sha256(preamble)] });
  return reports ? `${policy}; report-uri ${underBase(base, REPORT_PATH)}` : policy;
};

const collect =
  (file: string) =>
  (req: IncomingMessage, res: ServerResponse): void => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      appendFileSync(file, `${Buffer.concat(chunks).toString("utf8")}\n`);
      res.statusCode = 204;
      res.end();
    });
  };

/** Schickt die Policy mit jeder Antwort des Dev- und Preview-Servers, auch mit den Dateien der Engine. */
export const cspPlugin = ({
  embedOrigin = process.env.SCHREIBZEUG_EMBED_ORIGIN,
  reports = process.env.SCHREIBZEUG_CSP_REPORTS,
}: DevPolicyOptions = {}): Plugin => {
  let policy = "";
  let builderFramePolicy = "";
  const guard = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const path = (req.url ?? "/").split("?")[0] ?? "/";
    res.setHeader("Content-Security-Policy", isBuilderFrame(path) ? builderFramePolicy : policy);
    next();
  };
  return {
    name: "schreibzeug-csp",
    configResolved: (config) => {
      policy = devPolicy(config.base, { embedOrigin, reports });
      builderFramePolicy = devPolicy(config.base, { embedOrigin, builderFrame: true, reports });
    },
    configureServer: (server) => {
      server.middlewares.use(guard);
      if (reports) server.middlewares.use(underBase(server.config.base, REPORT_PATH), collect(reports));
    },
    configurePreviewServer: (server) => {
      server.middlewares.use(guard);
    },
  };
};
