import { beforeEach, describe, expect, it, vi } from "vitest";
import { createMediaUrls, forgetCopiedImages } from "../src/media";

const open = (media: Record<string, Uint8Array>) => {
  const paths: Record<string, string> = {};
  const urls = {
    getUrls: () => paths,
    getLocal: () => undefined,
    addUrls: (added: Record<string, string>) => void Object.assign(paths, added),
  };
  const mediaUrls = createMediaUrls(urls);
  mediaUrls.provide(media);
  return { release: mediaUrls.release, url: paths["media/image1.png"] as string };
};

const image = { "image1.png": new Uint8Array([1, 2, 3]) };

const followRevoked = (): string[] => {
  const revoked: string[] = [];
  vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void revoked.push(url));
  return revoked;
};

describe("createMediaUrls", () => {
  beforeEach(() => {
    forgetCopiedImages();
    vi.restoreAllMocks();
  });

  it("keeps a closed document's pictures until the next one with pictures closes", () => {
    const revoked = followRevoked();
    const first = open(image);
    const second = open(image);
    first.release();
    open({}).release();
    expect(revoked).toEqual([]);

    second.release();
    expect(revoked).toEqual([first.url]);
  });

  it("frees a document's pictures once, however often it is released", () => {
    const revoked = followRevoked();
    const { release } = open(image);
    release();
    release();
    expect(revoked).toEqual([]);
  });

  it("frees the closed document's pictures when the session ends, and an open one's as it closes", () => {
    const revoked = followRevoked();
    const closed = open(image);
    const still = open(image);
    closed.release();
    forgetCopiedImages();
    expect(revoked).toEqual([closed.url]);

    still.release();
    expect(revoked).toEqual([closed.url, still.url]);
  });
});
