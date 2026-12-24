import { describe, expect, it, vi } from "vitest";
import { createMediaUrls } from "../src/media";

const open = (media: Record<string, Uint8Array>) => {
  const paths: Record<string, string> = {};
  const urls = {
    getUrls: () => paths,
    addUrls: (added: Record<string, string>) => void Object.assign(paths, added),
  };
  const mediaUrls = createMediaUrls(urls);
  mediaUrls.provide(media);
  return { release: mediaUrls.release, url: paths["media/image1.png"] as string };
};

describe("createMediaUrls", () => {
  it("keeps a closed document's pictures until the next one with pictures closes", () => {
    const revoked: string[] = [];
    vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void revoked.push(url));
    const image = { "image1.png": new Uint8Array([1, 2, 3]) };
    const first = open(image);
    const second = open(image);
    first.release();
    open({}).release();
    expect(revoked).toEqual([]);

    second.release();
    expect(revoked).toEqual([first.url]);
  });
});
