import type { FileNode, SessionSave } from "@schreibzeug/files-api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Navigate } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useRef, useState } from "react";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { refreshFiles } from "../api/files";
import { editorOf, isLegacyFile, isTextFile, kindOf } from "../lib/format";
import { m } from "../paraglide/messages";
import { usePageTitle } from "../ui/document-title";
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

/** Der Dateiname, bei einer älteren Version mit ihrer Nummer: Beide Tabs sind oft zugleich offen. */
const titleOf = (node: FileNode | undefined, version: number | undefined): string => {
  if (!node) return m.open_page_title();
  return version === undefined
    ? node.name
    : `${node.name}, ${m.version_bar_version({ number: String(version) })}`;
};

/**
 * Opens a file from the server: a text file in the text editor, which saves it whole, anything
 * else in its editing session, which saves it back as a new version. Mit `version` diese ältere
 * Version, nur zum Ansehen und ohne Sitzung.
 */
export const EditPage = ({ fileId, version }: { fileId: string; version?: number | undefined }) => {
  const { queries } = useFiles();
  const { data, error } = useQuery(queries.node(fileId));
  usePageTitle(titleOf(data, version));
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
      <SessionPage fileId={fileId} node={data} />
      <RestoredNotice />
    </>
  ) : (
    <VersionPage fileId={fileId} node={data} version={version} />
  );
};

const SessionPage = ({ fileId, node }: { fileId: string; node: FileNode }) => {
  const [generation, setGeneration] = useState(0);
  const opened = useSessionFile(fileId, generation);
  /** Die Version, für die der Editor schon neu geöffnet hat, weil das Relay sie nannte. */
  const openedFor = useRef(0);
  // The newest version, in place of what the editor shows: after a restored one, or a lost right. Nennt das Relay
  // `stored` vor der Antwort auf das eigene Speichern, ist sie dann schon offen.
  const reopen = useCallback((stored?: FileNode) => {
    if (!stored || (stored.version ?? 0) > openedFor.current) setGeneration((current) => current + 1);
  }, []);
  const [notice, notify] = useNotice(10_000);

  const reopenToView = useCallback(() => {
    notify(m.edit_page_only_viewing());
    reopen();
  }, [notify, reopen]);

  const replacedBy = opened.status === "ready" ? opened.replacedBy : undefined;
  const reopenReplaced = useCallback(() => {
    openedFor.current = replacedBy ?? 0;
    notify(m.edit_page_replaced());
    reopen();
  }, [replacedBy, notify, reopen]);

  return (
    <>
      <PageNotice>{notice}</PageNotice>
      {opened.status === "loading" && <Loading />}
      {opened.status === "error" && <Failure message={opened.message} />}
      {opened.status === "ready" && (
        // Ohne Zugriff bleibt das Dokument stehen: Was nicht gespeichert ist, steht nur noch hier.
        <OpenedPage
          fileId={fileId}
          file={opened.file}
          node={node}
          noAccess={opened.noAccess}
          onRestored={reopen}
          onOnlyViewing={!opened.file.readOnly && node.role === "view" ? reopenToView : undefined}
          onReplaced={replacedBy === undefined ? undefined : reopenReplaced}
        />
      )}
    </>
  );
};

type OpenedPageProps = {
  fileId: string;
  file: OpenedFile & { parentId: string | null; owned: boolean };
  node: FileNode | undefined;
  noAccess: boolean;
  /** Öffnet die neueste Version; mit der, die gerade gespeichert ist, nur, wenn sie noch nicht offen ist. */
  onRestored: (stored?: FileNode) => void;
  /** Die Person darf die Datei, die zum Bearbeiten offen ist, nur noch ansehen: öffnet sie so neu. */
  onOnlyViewing: (() => void) | undefined;
  /** Jemand hat eine andere Version an die Stelle der offenen gesetzt: öffnet die. */
  onReplaced: (() => void) | undefined;
};

const OpenedPage = (props: OpenedPageProps) => {
  const { fileId, file, node, noAccess, onRestored, onOnlyViewing, onReplaced } = props;
  const { commands } = useFiles();
  const queryClient = useQueryClient();
  const store = useCallback(
    async (bytes: Uint8Array, session?: SessionSave) => {
      await commands.save(fileId, bytes, session);
      // Nicht abwarten: Gespeichert ist es schon, und fährt der Server gerade herunter, dauerte es Sekunden.
      void refreshFiles(queryClient);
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
        fileActions={noAccess ? withoutAccess(page.actions) : { ...page.actions, onOnlyViewing, onReplaced }}
        onRename={page.onRename}
        onCreateFile={createFile}
        folderId={file.owned ? file.parentId : null}
        onReplace={async (bytes, from) => {
          const stored = await commands.replace(fileId, bytes, from);
          void refreshFiles(queryClient);
          onRestored(stored);
        }}
        loadNewest={() => commands.content(fileId)}
      />
      {page.dialogs}
    </>
  );
};
