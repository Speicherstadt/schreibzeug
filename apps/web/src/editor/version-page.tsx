import type { FileNode } from "@schreibzeug/files-api";
import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { editorOf, isLegacyFile, kindOf } from "../lib/format";
import { m } from "../paraglide/messages";
import { VIEWS } from "./editor-views";
import { type FileActions, withoutCopy } from "./file-menu";
import { Failure, Loading } from "./page-states";
import { useEditorPage } from "./use-editor-page";
import { VersionBar } from "./version-bar";

/** Eine ältere Version kann nichts speichern: die Ansicht ist schreibgeschützt, dies bleibt ungenutzt. */
const saveNothing = async () => {};

/**
 * Eine ältere Version im Editor, nur zum Ansehen (`/edit/:id?version=n`): ihre Bytes, ohne
 * Bearbeitungssitzung und ohne Aufträge eines Assistenten, darüber die Versionsleiste. Nach dem
 * Wiederherstellen (hier oder im Dialog „Versionen“) öffnet der Editor die neueste.
 */
export const VersionPage = ({
  fileId,
  node,
  version,
}: {
  fileId: string;
  node: FileNode;
  version: number;
}) => {
  const { commands } = useFiles();
  const navigate = useNavigate();
  const content = useQuery({
    queryKey: ["files", "content", fileId, version],
    queryFn: () => commands.content(fileId, version),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 0,
    // Eine Version, die es nicht gibt (ausgedünnt, alter Link), meldet das sofort.
    retry: false,
  });
  const page = useEditorPage({
    name: node.name,
    node,
    parentId: node.parentId,
    owned: node.role === "owner",
    onRestored: () => void navigate({ to: "/edit/$fileId", params: { fileId }, replace: true }),
  });

  return (
    <div className="flex h-full flex-col">
      <VersionBar file={node} number={version} />
      <div className="min-h-0 flex-1">
        <VersionView node={node} content={content} actions={withoutCopy(page.actions)} page={page} />
      </div>
      {page.dialogs}
    </div>
  );
};

const VersionView = ({
  node,
  content,
  actions,
  page,
}: {
  node: FileNode;
  content: UseQueryResult<Uint8Array>;
  actions: FileActions;
  page: ReturnType<typeof useEditorPage>;
}) => {
  // Dasselbe Objekt über jedes Rendern: ein neues öffnete das Dokument neu (use-engine-editor.ts),
  // etwa sobald ein Dialog aufgeht, und die Engine nähme ihm dabei den Fokus (#211).
  const file = useMemo(
    () => content.data && { name: node.name, bytes: content.data, readOnly: true },
    [node.name, content.data],
  );
  // Nach einem Ausfall der Engine öffnet dieselbe Version in einem neuen Rahmen.
  const [opening, setOpening] = useState(0);
  if (content.isError) return <Failure message={messageOf(content.error)} />;
  if (!file) return <Loading />;
  const editor = editorOf(kindOf(node));
  if (!editor || editor === "text" || isLegacyFile(node))
    return <Failure message={m.edit_page_unsupported()} />;
  const View = VIEWS[editor];
  return (
    <View
      key={opening}
      file={file}
      name={node.name}
      onSave={saveNothing}
      fileActions={{ ...actions, onReopen: () => setOpening((current) => current + 1) }}
      onCreateFile={async (name, bytes, type) => (await page.createFile(name, bytes, type)).name}
    />
  );
};
