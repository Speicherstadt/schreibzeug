import {
  archivedSchema,
  type BlankFormat,
  type CreateInvite,
  type FileNode,
  folderListingSchema,
  ifMatchHeader,
  invitationSchema,
  inviteSchema,
  mediaSchema,
  nodeSchema,
  type SessionSave,
  type ShareRole,
  searchResultSchema,
  sessionSaveHeaders,
  sharedNodeSchema,
  shareSchema,
  storageSchema,
  type UpdateNode,
  versionSchema,
} from "@schreibzeug/files-api";
import {
  type FetchQueryOptions,
  keepPreviousData,
  type QueryClient,
  type QueryKey,
  queryOptions,
  useMutation,
  useQueryClient,
} from "@tanstack/react-query";
import { type ApiClient, expectBytes, expectJson, expectOk } from "./client";
import { rememberLost, sentOnline } from "./lost";

/** Query keys: everything about files sits under "files", so one invalidation refreshes every list. */
export const fileKeys = {
  all: ["files"] as const,
  /** Every folder that was read. */
  folders: ["files", "folder"] as const,
  folder: (folderId: string | null) => ["files", "folder", folderId ?? "root"] as const,
  node: (id: string) => ["files", "node", id] as const,
  recent: ["files", "recent"] as const,
  trash: ["files", "trash"] as const,
  shared: ["files", "shared"] as const,
  /** Every search. */
  searches: ["files", "search"] as const,
  search: (term: string) => ["files", "search", term] as const,
  shares: (id: string) => ["files", "shares", id] as const,
  invites: (id: string) => ["files", "invites", id] as const,
  invitation: (token: string) => ["invitation", token] as const,
  versions: (id: string) => ["files", "versions", id] as const,
  /** Under "files": every change to the files (useFileMutation) refreshes it with the lists. */
  storage: ["files", "storage"] as const,
};

const nodeList = nodeSchema.array();
const shareList = shareSchema.array();

/** The reads, as query options, so routes and components share keys and fetchers. */
export const fileQueries = (api: ApiClient) => ({
  folder: (folderId: string | null) =>
    queryOptions({
      queryKey: fileKeys.folder(folderId),
      queryFn: () =>
        expectJson(api.nodes.$get({ query: { parent: folderId ?? "root" } }), folderListingSchema),
    }),
  node: (id: string) =>
    queryOptions({
      queryKey: fileKeys.node(id),
      queryFn: () => expectJson(api.nodes[":id"].$get({ param: { id } }), nodeSchema),
    }),
  recent: () =>
    queryOptions({ queryKey: fileKeys.recent, queryFn: () => expectJson(api.recent.$get(), nodeList) }),
  trash: () =>
    queryOptions({ queryKey: fileKeys.trash, queryFn: () => expectJson(api.trash.$get(), nodeList) }),
  /** How much room is left; asked again every few minutes, since others fill the drive too. */
  storage: () =>
    queryOptions({
      queryKey: fileKeys.storage,
      queryFn: () => expectJson(api.storage.$get(), storageSchema),
      refetchInterval: 5 * 60_000,
    }),
  shared: () =>
    queryOptions({
      queryKey: fileKeys.shared,
      queryFn: () => expectJson(api.shared.$get(), sharedNodeSchema.array()),
    }),
  /** Files and folders by part of their name (GET /search); the earlier hits stay while the next load. */
  search: (term: string) =>
    queryOptions({
      queryKey: fileKeys.search(term),
      queryFn: () => expectJson(api.search.$get({ query: { q: term } }), searchResultSchema.array()),
      placeholderData: keepPreviousData,
    }),
  shares: (id: string) =>
    queryOptions({
      queryKey: fileKeys.shares(id),
      queryFn: () => expectJson(api.nodes[":id"].shares.$get({ param: { id } }), shareList),
    }),
  invites: (id: string) =>
    queryOptions({
      queryKey: fileKeys.invites(id),
      queryFn: () => expectJson(api.nodes[":id"].invites.$get({ param: { id } }), inviteSchema.array()),
    }),
  /** What a link shares; readable without signing in. */
  invitation: (token: string) =>
    queryOptions({
      queryKey: fileKeys.invitation(token),
      queryFn: () => expectJson(api.invites[":token"].$get({ param: { token } }), invitationSchema),
      retry: false,
    }),
  versions: (id: string) =>
    queryOptions({
      queryKey: fileKeys.versions(id),
      queryFn: () => expectJson(api.files[":id"].versions.$get({ param: { id } }), versionSchema.array()),
    }),
});

/** In den Papierkorb, zurück und endgültig weg. */
const trashCommands = (api: ApiClient) => ({
  trash: (id: string) => expectJson(api.nodes[":id"].trash.$post({ param: { id } }), nodeSchema),
  /** Endgültig, nur aus dem Papierkorb. */
  deleteForGood: (id: string) => expectOk(api.nodes[":id"].$delete({ param: { id } })),
  emptyTrash: () => expectOk(api.trash.$delete()),
  restore: (id: string) => expectJson(api.nodes[":id"].restore.$post({ param: { id } }), nodeSchema),
});

/** `signal` bricht ab, auch mitten in der Datei. */
const uploadTo =
  (api: ApiClient) =>
  (parentId: string | null, file: File, signal?: AbortSignal): Promise<FileNode> =>
    expectJson(
      api.files.$post(
        { form: { file, ...(parentId ? { parentId } : {}) } },
        signal ? { init: { signal } } : undefined,
      ),
      nodeSchema,
    );

/**
 * Woraus die Datei gemacht ist, die an die Stelle der offenen kommt. Fehlt ihr etwas, scheitert das Speichern mit
 * `changed_since`: eine Änderung der Sitzung (`session`), oder eine Version, die neuer ist als die mit diesem
 * SHA-256 (`over`).
 */
export type MadeFrom = { session?: SessionSave | undefined; over?: string | undefined };

/** Speichert `bytes` als neue Version; was für ein Speichern es ist, sagen die Köpfe. */
const putContent = (api: ApiClient, id: string, bytes: Uint8Array, headers: Record<string, string>) =>
  // hc types only form and JSON bodies; `init` is spread last into fetch (hono/dist/client/client.js).
  expectJson(
    api.files[":id"].content.$put(
      { param: { id } },
      {
        init: {
          body: bytes as BodyInit,
          headers: { "content-type": "application/octet-stream", ...headers },
        },
      },
    ),
    nodeSchema,
  );

/** The writes. Each returns the node it touched; the lists are refreshed afterwards. */
export const fileCommands = (api: ApiClient) => ({
  createFolder: (parentId: string | null, name: string) =>
    expectJson(api.folders.$post({ json: { parentId, name } }), nodeSchema),
  createBlank: (parentId: string | null, name: string, format: BlankFormat) =>
    expectJson(api.files.blank.$post({ json: { parentId, name, format } }), nodeSchema),
  upload: uploadTo(api),
  /** A copy of the file behind another app's link, as a new file (POST /files/import). */
  importFile: (url: string, name?: string) =>
    expectJson(api.files.import.$post({ json: { url, ...(name ? { name } : {}) } }), nodeSchema),
  /**
   * Saves `version` to the archive (POST /files/:id/archive): the PDF/A made of it and, with
   * `original`, the file itself. The version is kept from then on.
   */
  archive: (
    id: string,
    { pdf, original, version }: { pdf: Uint8Array | null; original: boolean; version: number },
  ) =>
    expectJson(
      api.files[":id"].archive.$post({
        param: { id },
        form: {
          ...(pdf ? { pdf: new File([pdf as BlobPart], "archiv.pdf", { type: "application/pdf" }) } : {}),
          ...(original ? { original: "true" as const } : {}),
          version: String(version),
        },
      }),
      archivedSchema,
    ),
  update: (id: string, update: UpdateNode) =>
    expectJson(api.nodes[":id"].$patch({ param: { id }, json: update }), nodeSchema),
  ...trashCommands(api),
  /** Wie die Abfrage `node`, aber ohne TanStack Query, dessen 401 zur Anmeldung führt (main.tsx). */
  readNode: (id: string) => expectJson(api.nodes[":id"].$get({ param: { id } }), nodeSchema),
  content: (id: string, version?: number) =>
    expectBytes(
      api.files[":id"].content.$get({ param: { id }, query: version ? { version: String(version) } : {} }),
    ),
  contentUrl: (id: string, version?: number) =>
    api.files[":id"].content
      .$url({ param: { id }, query: version ? { version: String(version) } : {} })
      .toString(),
  copy: (id: string) => expectJson(api.files[":id"].copy.$post({ param: { id } }), nodeSchema),
  restoreVersion: (id: string, number: number) =>
    expectJson(
      api.files[":id"].versions[":number"].restore.$post({ param: { id, number: String(number) } }),
      nodeSchema,
    ),
  keepVersion: (id: string, number: number, kept: boolean) =>
    expectJson(
      api.files[":id"].versions[":number"].$patch({ param: { id, number: String(number) }, json: { kept } }),
      versionSchema,
    ),
  share: (id: string, email: string, role: ShareRole) =>
    expectJson(api.nodes[":id"].shares.$put({ param: { id }, json: { email, role } }), shareList),
  unshare: (id: string, userId: string) =>
    expectJson(api.nodes[":id"].shares[":userId"].$delete({ param: { id, userId } }), shareList),
  createInvite: (id: string, input: CreateInvite) =>
    expectJson(api.nodes[":id"].invites.$post({ param: { id }, json: input }), inviteSchema),
  removeInvite: (id: string, token: string) =>
    expectOk(api.nodes[":id"].invites[":token"].$delete({ param: { id, token } })),
  acceptInvite: (token: string) =>
    expectJson(api.invites[":token"].accept.$post({ param: { token } }), nodeSchema),
  /** `session`: the shared session the file comes from and how much of its log it holds. */
  save: (id: string, bytes: Uint8Array, session?: SessionSave) =>
    putContent(api, id, bytes, session ? sessionSaveHeaders(session) : {}),
  /**
   * Speichert eine aus dem offenen Dokument gemachte Datei an seiner Stelle (files-api `SessionSave.replaces`):
   * 409 „changed_since“, wenn ihr eine Änderung fehlt, oder mit `over`, wenn inzwischen jemand gespeichert hat.
   */
  replace: (id: string, bytes: Uint8Array, { session, over }: MadeFrom) =>
    putContent(api, id, bytes, {
      ...(session ? sessionSaveHeaders({ ...session, replaces: true }) : {}),
      ...(over ? { "if-match": ifMatchHeader(over) } : {}),
    }),
  /**
   * Saves only over the version whose content has that SHA-256: a conflict (409, code "changed_since")
   * when someone saved in between (the text editor; files-api ifMatchOf).
   */
  saveOver: (id: string, bytes: Uint8Array, sha256: string) =>
    putContent(api, id, bytes, { "if-match": ifMatchHeader(sha256) }),
  addImage: (id: string, bytes: Uint8Array) =>
    expectJson(
      api.files[":id"].media.$post(
        { param: { id } },
        { init: { body: bytes as BodyInit, headers: { "content-type": "application/octet-stream" } } },
      ),
      mediaSchema,
    ),
});

export type FileCommands = ReturnType<typeof fileCommands>;

/**
 * Fragt jetzt ab, was der Server sagt, mitten in einem Ablauf, der danach etwas sendet. Ohne Netz scheitert das
 * gleich: `fetchQuery` allein wartete, gäbe auch eine schon wartende Abfrage nur weiter (query-core, query.ts,
 * `fetch`), und der Ablauf liefe von selbst weiter, sobald das Netz wieder da ist.
 */
export async function askNow<T, K extends QueryKey>(
  queryClient: QueryClient,
  options: FetchQueryOptions<T, Error, T, K>,
): Promise<T> {
  await queryClient.cancelQueries({ queryKey: options.queryKey, exact: true });
  return queryClient.fetchQuery({ ...options, staleTime: 0, networkMode: "always" });
}

export const refreshFiles = (queryClient: QueryClient) =>
  queryClient.invalidateQueries({ queryKey: fileKeys.all });

/**
 * A write that refreshes every file list when it has gone through. It counts as under way until the lists are
 * new, so no button of a row that is about to go works twice; `waitForLists: false` where a dialog closes with the answer.
 */
export const useFileMutation = <A extends unknown[], T = FileNode>(
  run: (...args: A) => Promise<T>,
  { waitForLists = true }: { waitForLists?: boolean } = {},
) => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (args: A) => run(...args),
    onMutate: sentOnline,
    onSuccess: () => {
      const refreshed = refreshFiles(queryClient);
      return waitForLists ? refreshed : undefined;
    },
    // Nicht darauf warten: Ist der Server weg, käme die Meldung erst nach den Versuchen der Listen (7 s).
    onError: (error, _args, sent) => {
      rememberLost(error, sent);
      void refreshFiles(queryClient);
    },
  });
};
