import { type ServerInfo, serverInfoSchema } from "@schreibzeug/files-api";
import { createContext, type ReactNode, useContext } from "react";
import { m } from "../paraglide/messages";
import { type AccountsApi, accountsApi } from "./accounts";
import type { ApiClient } from "./client";
import { fileCommands, fileQueries } from "./files";
import { type SignatureRequestApi, type SigningApi, signatureRequestApi, signingApi } from "./signing";
import { type TokenApi, tokenApi } from "./tokens";

export type Files = {
  queries: ReturnType<typeof fileQueries>;
  commands: ReturnType<typeof fileCommands>;
  /** The WebSocket address of a file's editing session (apps/server src/collab/routes.ts). */
  collabUrl: (fileId: string) => string;
  /**
   * The WebSocket an open editor takes an assistant's jobs over (apps/server src/agent/routes.ts), for
   * the person who opened the document: the server refuses it once someone else is signed in.
   */
  agentUrl: (fileId: string, userId: string) => string;
  /** Where an image added to a file while editing is served (apps/server src/files/routes.ts). */
  mediaUrl: (fileId: string, name: string) => string;
  /** A Schreibzeug server, or the desktop app's files on this computer (apps/local). */
  info: ServerInfo;
  /** Personal access tokens, for MCP clients such as Claude Code; only on a server. */
  tokens: TokenApi;
  /** Die eigene Rolle und, für Admins, die Konten des Servers; nur auf einem Server. */
  accounts: AccountsApi;
  /** Signing a PDF through a link, without an account; only on a server. */
  signing: SigningApi;
  /** Requesting signatures on a PDF, for its owner; only on a server. */
  signatureRequests: SignatureRequestApi;
  /** Where an MCP client connects (apps/server src/mcp.ts). */
  mcpUrl: string;
};

const FilesContext = createContext<Files | null>(null);

/** `overrides`: the demo shows images from the page itself (src/demo/media.ts). */
export const createFiles = (
  api: ApiClient,
  baseUrl: string,
  info: ServerInfo,
  overrides: Partial<Pick<Files, "mediaUrl">> = {},
): Files => ({
  queries: fileQueries(api),
  commands: fileCommands(api),
  collabUrl: (fileId) => `${baseUrl.replace(/^http/, "ws")}/api/collab/${fileId}`,
  agentUrl: (fileId, userId) =>
    `${baseUrl.replace(/^http/, "ws")}/api/agent/${fileId}?user=${encodeURIComponent(userId)}`,
  mediaUrl: (fileId, name) => `${baseUrl}/api/files/${fileId}/media/${name}`,
  info,
  tokens: tokenApi(api),
  accounts: accountsApi(api),
  signing: signingApi(api),
  signatureRequests: signatureRequestApi(api),
  mcpUrl: `${baseUrl}/mcp`,
  ...overrides,
});

/**
 * Which kind of server this is (`/api/info`). A server from before that route answers 404: that
 * one is a Schreibzeug server, as is anything that does not answer as expected.
 */
export const fetchServerInfo = async (baseUrl: string): Promise<ServerInfo> => {
  const reply = await fetch(`${baseUrl}/api/info`).catch(() => null);
  const parsed = serverInfoSchema.safeParse(reply?.ok ? await reply.json().catch(() => null) : null);
  return parsed.success ? parsed.data : { mode: "server" };
};

/** What the user's own files are called: "Meine Dateien", or the folder's name on this computer. */
export const rootLabel = (info: ServerInfo): string =>
  info.mode === "local" ? info.rootName : m.context_my_files();

/** Hands the server connection down; the desktop app will pass a client for another server. */
export const FilesProvider = ({ files, children }: { files: Files; children: ReactNode }) => (
  <FilesContext.Provider value={files}>{children}</FilesContext.Provider>
);

export const useFiles = (): Files => {
  const files = useContext(FilesContext);
  if (!files) throw new Error("useFiles needs a FilesProvider");
  return files;
};
