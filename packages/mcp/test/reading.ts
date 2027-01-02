import type { RunContext } from "../src/tool";

export const FILE_ID = "8c2a5f8e-6a43-4f0b-9a55-0d6f0a3b1e11";

/** Womit ein lesendes Werkzeug läuft, wenn hinter FILE_ID diese Datei liegt. */
export const reading = (name: string, content: Uint8Array): RunContext => {
  const at = "2027-01-02T10:00:00Z";
  const node = {
    id: FILE_ID,
    parentId: null,
    kind: "file",
    name,
    mime: null,
    size: content.length,
    version: 1,
    createdAt: at,
    updatedAt: at,
    trashedAt: null,
    role: "owner",
  };
  return {
    api: async (path) =>
      path.endsWith("/content") ? new Response(content as Uint8Array<ArrayBuffer>) : Response.json(node),
    origin: "https://example.org",
    confirm: async () => "not_asked",
    signal: new AbortController().signal,
  };
};
