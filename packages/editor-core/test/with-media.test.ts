import { describe, expect, it } from "vitest";
import { themePictures, withMediaOf } from "../src/media";

const media = (name: string) => {
  const given: unknown[] = [];
  const run = withMediaOf(
    { getUrls: () => ({ [`media/${name}`]: "/gone" }) } as never,
    { fetch: async () => new Response("{}", { status: 404 }) } as never,
  )(async (files) => given.push(files));
  return { given, run };
};

describe("withMediaOf", () => {
  // Am echten Konverter gemessen: Bei diesen Endungen bricht x2t ab, wenn das Dokument das leere Bild braucht.
  it.each(["png", "jpg", "jpeg", "gif", "bmp", "PNG"])(
    "hands over a .%s that does not load empty",
    async (end) => {
      const { given, run } = media(`image1.${end}`);
      await run;
      expect(given).toEqual([{ [`image1.${end}`]: new Uint8Array(0) }]);
    },
  );

  // Diese schriebe x2t leer in die Datei, ohne abzubrechen.
  it.each(["bin", "mp4", "mp3"])("converts nothing when a .%s cannot be read", async (end) => {
    const { given, run } = media(`object1.${end}`);
    await expect(run).rejects.toThrow("HTTP 404");
    expect(given).toEqual([]);
  });

  it("adds the pictures of the design chosen by now, by the name the document has for them", async () => {
    const base = "https://app.example/sdkjs/slide/themes/";
    const images: Record<string, { Status: number }> = { "blob:foto": { Status: 1 } };
    const asked: string[] = [];
    const withMedia = withMediaOf(
      { getUrls: () => ({ "media/image1.png": "blob:foto" }) } as never,
      {
        fetch: async (url: string) => {
          asked.push(url);
          return new Response(new Uint8Array([asked.length]));
        },
      } as never,
      undefined,
      () => themePictures({ ThemeLoader: { ThemesUrlAbs: base }, ImageLoader: { map_image_index: images } }),
    );
    images[`${base}theme5/media/image1.jpg`] = { Status: 1 };
    expect(await withMedia(async (files) => files)).toEqual({
      "image1.png": new Uint8Array([1]),
      "theme5/media/image1.jpg": new Uint8Array([2]),
    });
    expect(asked).toEqual(["blob:foto", `${base}theme5/media/image1.jpg`]);
  });
});

it("knows no pictures of designs in the other editors", () => {
  expect(themePictures({ ImageLoader: { map_image_index: { "blob:foto": { Status: 1 } } } })).toEqual({});
});
