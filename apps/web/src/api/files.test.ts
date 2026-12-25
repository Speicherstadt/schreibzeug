import { afterEach, expect, it, vi } from "vitest";
import { createApiClient } from "./client";
import { fileCommands } from "./files";

afterEach(() => vi.unstubAllGlobals());

it("nennt beim Speichern die Sitzung und wer speichert", async () => {
  const fetch = vi.fn(async (_url: unknown, _init?: RequestInit) => new Response("{}", { status: 500 }));
  vi.stubGlobal("fetch", fetch);
  const session = { baseVersion: 5, index: 40, key: "0b6e1c52", member: "5d2c7b9e" };
  const { save } = fileCommands(createApiClient("http://localhost"));
  await expect(save("f", new Uint8Array(), session)).rejects.toThrow();
  const headers = new Headers(fetch.mock.calls[0]?.[1]?.headers);
  expect(headers.get("x-schreibzeug-session-save")).toBe("5:40:0b6e1c52");
  expect(headers.get("x-schreibzeug-session-member")).toBe("5d2c7b9e");
});
