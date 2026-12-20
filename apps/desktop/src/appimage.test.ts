import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const tauri = join(import.meta.dirname, "../src-tauri");
const config = JSON.parse(readFileSync(join(tauri, "tauri.conf.json"), "utf8"));
const files: Record<string, string> = config.bundle.linux.appimage.files;

/** Tauri writes the main binary's name, the Cargo package, into the desktop entry's Icon=. */
const iconName = readFileSync(join(tauri, "Cargo.toml"), "utf8").match(/^name = "(.+)"$/m)?.[1];

/** Width and height from a PNG's IHDR chunk. */
const pngSize = (path: string) => {
  const png = readFileSync(path);
  return `${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`;
};

describe("the AppImage's icon", () => {
  // The AppImage catalog (appimage.github.io, code/worker.sh) looks for the icon named by Icon= in
  // a 128x128, 256x256 or 512x512 folder; the bundler (sharun_cef.rs) leaves usr/share/icons out.
  it("lies under the desktop entry's icon name in a size folder the catalog searches", () => {
    expect(iconName).toBe("schreibzeug-desktop");
    const icons = Object.entries(files).filter(([target]) =>
      new RegExp(`^/usr/share/icons/hicolor/(128x128|256x256|512x512)/apps/${iconName}\\.png$`).test(target),
    );
    expect(icons).not.toHaveLength(0);
    for (const [target, source] of icons) {
      expect(target).toContain(`/${pngSize(join(tauri, source))}/`);
    }
  });
});
