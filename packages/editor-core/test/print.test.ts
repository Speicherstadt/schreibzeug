import { describe, expect, it } from "vitest";
import type { FontLoader, PrintPage } from "../src/engine-types";
import {
  builtInFonts,
  decodeWebFont,
  fontsForPdf,
  loadedFontFiles,
  namePicturesInCommands,
} from "../src/print";

const loader = {
  fontFilesPath: "../../../../fonts/",
  fontFiles: [
    { Id: "000", Status: 0 },
    { Id: "001", Status: -1 },
    { Id: "002", Status: 0 },
    { Id: "003", Status: 1 },
  ].map((file) => ({ ...file, LoadingCounter: 0 })),
};

describe("fonts for a PDF", () => {
  it("takes the fonts the engine has loaded, not those it gave up", () => {
    expect(loadedFontFiles(loader)).toEqual(["000", "002"]);
  });

  it("undoes the obfuscation of the first 32 bytes, as the engine does", () => {
    // The start of an obfuscated TrueType font: 00 01 00 00 after decoding.
    const obfuscated = new Uint8Array([0xa0, 0x67, 0xd6, 0x20, ...new Array(40).fill(7)]);
    const plain = decodeWebFont(obfuscated);
    expect([...plain.slice(0, 4)]).toEqual([0, 1, 0, 0]);
    expect(plain[33]).toBe(7);
    expect(obfuscated[1]).toBe(0x67);
  });

  it("fetches them from the engine's font folder", async () => {
    const urls: string[] = [];
    const fonts = await fontsForPdf(
      loader,
      [],
      "https://office.example.org/engine/frame/editor/word/main/index.html",
      async (url) => {
        urls.push(url);
        return new Uint8Array(4);
      },
    );
    expect(urls).toEqual([
      "https://office.example.org/engine/fonts/000",
      "https://office.example.org/engine/fonts/002",
    ]);
    expect(fonts.map((font) => font.name)).toEqual(["000", "002"]);
  });

  it("reads the bytes of the engine's own font, not those of another one it has loaded", () => {
    // Wie nach checkAllFonts (sdkjs common/Drawings/Externals.js): Der Eintrag vom Server heißt gleich und bleibt ungeladen.
    const loaded: FontLoader = {
      fontFilesPath: "",
      fontFiles: [
        { Id: "000", Status: -1, stream_index: -1 },
        { Id: "001", Status: 0, stream_index: 2 },
        { Id: "000", Status: 0, stream_index: 1 },
      ],
      fontInfos: [
        { indexR: 1, faceIndexR: 0 },
        { indexR: 2, faceIndexR: 0 },
      ],
      map_font_index: { Arial: 0, ASCW3: 1 },
    };
    const streams = [[10], [11], [12]].map((bytes) => ({ data: new Uint8Array(bytes), size: 1 }));
    const fonts = builtInFonts(loaded, (index) => streams[index] ?? { data: new Uint8Array(), size: 0 });
    expect(fonts).toEqual([{ name: "000", bytes: new Uint8Array([11]) }]);
  });
});

describe("pictures in the print commands", () => {
  const urls: Record<string, string> = {
    "blob:https://app/1": "media/image1.png",
    "blob:https://app/2": "media/image2.svg",
  };

  const commandsOf = (draw: (page: PrintPage) => void) => {
    const calls: unknown[][] = [];
    class Page implements PrintPage {
      put_brushTexture(...values: unknown[]) {
        calls.push(["texture", ...values]);
      }
      drawImage(...values: unknown[]) {
        calls.push(["image", ...values]);
      }
    }
    const page = new Page();
    namePicturesInCommands(Page, { getLocal: (url) => urls[url] }, () => draw(page));
    const named = calls.splice(0);
    // Danach ist die Engine wieder, wie sie war.
    page.put_brushTexture("blob:https://app/1", 0);
    page.drawImage("blob:https://app/1", 1, 2, 3, 4);
    expect(calls).toEqual([
      ["texture", "blob:https://app/1", 0],
      ["image", "blob:https://app/1", 1, 2, 3, 4],
    ]);
    return named;
  };

  it("names a picture of the opened file as the file does", () => {
    const calls = commandsOf((page) => {
      page.put_brushTexture("blob:https://app/1", 0);
      page.drawImage("blob:https://app/1", 1, 2, 3, 4);
    });
    expect(calls).toEqual([
      ["texture", "media/image1.png", 0],
      ["image", "media/image1.png", 1, 2, 3, 4, true],
    ]);
  });

  it("leaves every other address to the engine", () => {
    const calls = commandsOf((page) => {
      page.put_brushTexture("https://app/api/images/2.png", 1);
      page.put_brushTexture("blob:https://app/unknown", 0);
      page.drawImage("https://app/api/images/2.png", 1, 2, 3, 4, false);
    });
    expect(calls).toEqual([
      ["texture", "https://app/api/images/2.png", 1],
      ["texture", "blob:https://app/unknown", 0],
      ["image", "https://app/api/images/2.png", 1, 2, 3, 4, false],
    ]);
  });

  // Unter dem Namen eines SVG liegt für das PDF ein PNG (apps/web/src/editor/engine.ts renderPdf).
  it("names an SVG too, and draws no bullet without a name", () => {
    const calls = commandsOf((page) => {
      page.put_brushTexture("blob:https://app/2", 0);
      page.drawImage("blob:https://app/2", 1, 2, 3, 4);
      page.drawImage("blob:https://app/unknown", 1, 2, 3, 4);
    });
    expect(calls).toEqual([
      ["texture", "media/image2.svg", 0],
      ["image", "media/image2.svg", 1, 2, 3, 4, true],
    ]);
  });

  it("leaves the engine as it was when drawing fails", () => {
    class Page implements PrintPage {
      put_brushTexture() {}
      drawImage() {}
    }
    const { put_brushTexture, drawImage } = Page.prototype;
    const failing = () => {
      throw new Error("no page");
    };
    expect(() => namePicturesInCommands(Page, { getLocal: () => undefined }, failing)).toThrow("no page");
    expect(Page.prototype.put_brushTexture).toBe(put_brushTexture);
    expect(Page.prototype.drawImage).toBe(drawImage);
  });
});
