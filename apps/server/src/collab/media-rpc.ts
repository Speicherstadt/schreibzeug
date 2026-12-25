const MEDIA_PREFIX = "media/";

/**
 * Where an engine loads an image that reached it by name inside someone's change
 * (common/CollaborativeEditingBase.js SendImagesUrlsFromChanges: an rpc of type "pathurls" with
 * "media/<name>" paths). The Document Server answers with signed storage URLs
 * (DocsCoServer.js startRPC, canvasservice.js commandPathUrls); here the image route of the file
 * serves them (apps/server src/files/routes.ts), relative to the engine's own origin. Any other rpc
 * gets no answer.
 */
export const mediaAnswers = (
  fileId: string,
  { responseKey, data }: Record<string, unknown>,
): Record<string, unknown>[] => {
  const request = data as { type?: unknown; data?: unknown } | undefined;
  if (request?.type !== "pathurls" || !Array.isArray(request.data)) return [];
  const urls = request.data.map((path) =>
    typeof path === "string" && path.startsWith(MEDIA_PREFIX)
      ? `/api/files/${fileId}/media/${encodeURIComponent(path.slice(MEDIA_PREFIX.length))}`
      : "",
  );
  return [{ type: "rpc", responseKey, data: { type: "pathurls", status: "ok", data: urls } }];
};
