import { afterEach, describe, expect, it, vi } from "vitest";
import { createApiClient } from "./client";
import { signingApi } from "./signing";

afterEach(() => vi.restoreAllMocks());

/** Wohin die Anfragen gehen, mit dem Pfad, wie der Browser ihn auflöst (`..` eingeschlossen). */
const pathsOf = async (token: string) => {
  const paths: string[] = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    paths.push(new URL(input instanceof Request ? input.url : String(input)).pathname);
    return new Response(JSON.stringify({}), { status: 404 });
  });
  const api = signingApi(createApiClient("http://localhost"));
  await Promise.allSettled([
    api.read(token),
    api.content(token),
    api.sign(token, [[{ x: 1, y: 1 }]]),
    api.decline(token, ""),
  ]);
  return paths;
};

// sicherheit-pruefen zu #169, Hinweis 1: Der Router dekodiert den Parameter, der Client setzte ihn
// unkodiert ein. Ein Link mit „/..“ schickte die Anfragen der Gastseite so an andere Routen.
describe("the client for a link to sign", () => {
  it("keeps every request under /api/sign/, whatever the link holds", async () => {
    const paths = await pathsOf("x/../../files/opfer");
    expect(paths).toHaveLength(4);
    for (const path of paths) expect(path).toMatch(/^\/api\/sign\/x%2F\.\.%2F\.\.%2Ffiles%2Fopfer(\/|$)/);
  });

  it("leaves a real link as it is", async () => {
    expect(await pathsOf("Qw3rT7yU1iO5pA9sD2fG6hJ0kL4zX8cV")).toEqual([
      "/api/sign/Qw3rT7yU1iO5pA9sD2fG6hJ0kL4zX8cV",
      "/api/sign/Qw3rT7yU1iO5pA9sD2fG6hJ0kL4zX8cV/content",
      "/api/sign/Qw3rT7yU1iO5pA9sD2fG6hJ0kL4zX8cV/sign",
      "/api/sign/Qw3rT7yU1iO5pA9sD2fG6hJ0kL4zX8cV/decline",
    ]);
  });
});
