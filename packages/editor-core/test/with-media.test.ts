import { describe, expect, it } from "vitest";
import { withMediaOf } from "../src/media";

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
});
