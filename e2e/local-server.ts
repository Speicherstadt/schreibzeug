/**
 * Starts the local server (apps/local) for the E2E run over an empty folder. Playwright starts it
 * (playwright.config.ts) and stops it after.
 *
 * E2E_LOCAL_PORT: set by playwright.config.ts.
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { E2E_LOCAL_ROOT, E2E_LOCAL_TOKEN } from "./local";

await rm(join(E2E_LOCAL_ROOT, ".."), { recursive: true, force: true });
await mkdir(E2E_LOCAL_ROOT, { recursive: true });

// The Playwright image of the CI has no gio (Ubuntu's libglib2.0-bin), and on Linux deleting needs it
// (apps/local/src/trash.ts). This one moves the file away as the real one does, and leaves the trash of whoever runs
// the tests alone.
const bin = join(E2E_LOCAL_ROOT, "..", "bin");
await mkdir(bin);
await writeFile(
  join(bin, "gio"),
  `#!/bin/sh
# gio trash -- <path>
mv -- "$3" "$(mktemp -d "$(dirname "$0")/../trash-XXXXXX")"
`,
  { mode: 0o755 },
);

const server = Bun.spawn(["bun", join(import.meta.dir, "../apps/local/src/main.ts")], {
  env: {
    ...process.env,
    PATH: `${bin}${delimiter}${process.env.PATH}`,
    SCHREIBZEUG_LOCAL_ROOT: E2E_LOCAL_ROOT,
    SCHREIBZEUG_LOCAL_TOKEN: E2E_LOCAL_TOKEN,
    SCHREIBZEUG_LOCAL_CACHE: join(E2E_LOCAL_ROOT, "..", "media"),
    PORT: process.env.E2E_LOCAL_PORT ?? "3200",
  },
  stdio: ["inherit", "inherit", "inherit"],
});

for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => server.kill(signal));
process.exit(await server.exited);
