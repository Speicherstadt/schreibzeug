import type { FileNode, SessionSave } from "@schreibzeug/files-api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { isApiFailure, messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { refreshFiles } from "../api/files";
import { editorOf, isLegacyFile, isTextFile, kindOf } from "../lib/format";
import { m } from "../paraglide/messages";
import { useNotice } from "../ui/use-notice";
import { ConvertPage } from "./convert-page";
import { VIEWS } from "./editor-views";
import { withoutAccess } from "./file-menu";
import type { OpenedFile } from "./opened-file";
import { Failure, Loading } from "./page-states";
import { useEditorPage } from "./use-editor-page";
import { useSessionFile } from "./use-session-file";
import { PageNotice, RestoredNotice } from "./version-bar";
import { VersionPage } from "./version-page";

/** CodeMirror and its Markdown come with the first text file opened, not with every page. */
const TextPage = lazy(() => import("./text-page").then(({ TextPage }) => ({ default: TextPage })));

/**
 * Opens a file from the server: a text file in the text editor, which saves it whole, anything
 * else in its editing session, which saves it back as a new version. Mit `version` diese ältere
 * Version, nur zum Ansehen und ohne Sitzung.
 */
export const EditPage = ({ fileId, version }: { fileId: string; version?: number | undefined }) => {
  const { queries, info } = useFiles();
  const { data, error } = useQuery(queries.node(fileId));
  // Once known, a failed refresh of the node (lists refresh after every save) keeps the editor open.
  if (!data) return error ? <Failure message={messageOf(error)} /> : <Loading />;
  // Die aktuelle Version ist keine ältere: sie öffnet der Editor wie sonst.
  if (version !== undefined && version === data.version)
    return <Navigate to="/edit/$fileId" params={{ fileId }} replace />;
  if (isTextFile(data))
    return (
      <Suspense fallback={<Loading />}>
        <TextPage fileId={fileId} node={data} version={version} />
        {version === undefined && <RestoredNotice />}
      </Suspense>
    );
  return version === undefined ? (
    <>
      <SessionPage
        fileId={fileId}
        node={data}
        // Auf dem eigenen Rechner heißt 404 nur, dass die Datei dort nicht mehr liegt.
        noAccess={info.mode === "server" && isApiFailure(error) && error.status === 404}
      />
      <RestoredNotice />
    </>
  ) : (
    <VersionPage fileId={fileId} node={data} version={version} />
  );
};

type SessionPageProps = {
  fileId: string;
  node: FileNode;
  /** Die Person darf die Datei nicht mehr öffnen, seit sie hier offen ist. */
  noAccess: boolean;
};

const SessionPage = ({ fileId, node, noAccess }: SessionPageProps) => {
  const [generation, setGeneration] = useState(0);
  const opened = useSessionFile(fileId, generation);
  // The newest version, in place of what the editor shows: after a restored one, or a lost right.
  const reopen = useCallback(() => setGeneration((current) => current + 1), []);
  const [notice, notify] = useNotice(10_000);

  const isReady = opened.status === "ready";
  const mayOnlyView = isReady && !opened.file.readOnly && node.role === "view";
  useEffect(() => {
    if (!mayOnlyView) return;
    notify(m.edit_page_only_viewing());
    reopen();
  }, [mayOnlyView, notify, reopen]);
  // Das Dokument bleibt stehen: Neu öffnen ginge nicht, und ungespeicherter Text wäre fort.
  const lostAccess = isReady && noAccess;
  useEffect(() => {
    if (lostAccess) notify(m.edit_page_no_access());
  }, [lostAccess, notify]);

  return (
    <>
      <PageNotice>{notice}</PageNotice>
      {opened.status === "loading" && <Loading />}
      {opened.status === "error" && <Failure message={opened.message} />}
      {opened.status === "ready" && (
        <OpenedPage fileId={fileId} file={opened.file} node={node} noAccess={noAccess} onRestored={reopen} />
      )}
    </>
  );
};

type OpenedPageProps = {
  fileId: string;
  file: OpenedFile & { parentId: string | null; owned: boolean };
  node: FileNode | undefined;
  noAccess: boolean;
  onRestored: () => void;
};

const OpenedPage = ({ fileId, file, node, noAccess, onRestored }: OpenedPageProps) => {
  const { commands } = useFiles();
  const queryClient = useQueryClient();
  const store = useCallback(
    async (bytes: Uint8Array, session?: SessionSave) => {
      await commands.save(fileId, bytes, session);
      await refreshFiles(queryClient);
    },
    [commands, fileId, queryClient],
  );
  const page = useEditorPage({
    name: file.name,
    node,
    parentId: file.parentId,
    owned: file.owned,
    onRestored,
  });
  const createFile = async (name: string, bytes: Uint8Array, type: string) =>
    (await page.createFile(name, bytes, type)).name;

  if (isLegacyFile({ kind: "file", name: file.name })) {
    return <ConvertPage file={file} name={node?.name ?? file.name} onClose={() => void page.close()} />;
  }
  const editor = editorOf(kindOf({ kind: "file", name: file.name }));
  if (!editor || editor === "text") return <Failure message={m.edit_page_unsupported()} />;
  const View = VIEWS[editor];
  return (
    <>
      <View
        file={file}
        fileId={fileId}
        name={node?.name ?? file.name}
        onSave={store}
        fileActions={noAccess ? withoutAccess(page.actions) : page.actions}
        onRename={page.onRename}
        onCreateFile={createFile}
        folderId={file.owned ? file.parentId : null}
        onReplace={async (bytes) => {
          await store(bytes);
          onRestored();
        }}
      />
      {page.dialogs}
    </>
  );
};
