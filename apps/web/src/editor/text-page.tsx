import { copyName, type FileNode } from "@schreibzeug/files-api";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useCallback, useRef, useState } from "react";
import { useUser } from "../account/context";
import { isApiFailure, ownFailure } from "../api/client";
import { useFiles } from "../api/context";
import { refreshFiles } from "../api/files";
import { kindOf } from "../lib/format";
import { textDrafts } from "../lib/text-drafts";
import { m } from "../paraglide/messages";
import { withoutCopy } from "./file-menu";
import { Failure, Loading } from "./page-states";
import { TextView } from "./text-view";
import { useEditorPage } from "./use-editor-page";
import { useTextFile } from "./use-text-file";
import type { SaveOutcome } from "./use-text-save";
import { VersionBar } from "./version-bar";

const MAX_COPY_ATTEMPTS = 20;

/**
 * A Markdown or plain text file from the server. It has no editing session: the text editor saves
 * the whole file, each save made over the version before it, and a save over a version someone
 * else replaced meanwhile asks what to do (use-text-save.ts). Mit `version` diese ältere Version,
 * nur zum Ansehen, unter der Versionsleiste.
 */
export const TextPage = ({
  fileId,
  node,
  version,
}: {
  fileId: string;
  node: FileNode;
  version?: number | undefined;
}) => {
  const { commands } = useFiles();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const [generation, setGeneration] = useState(0);
  const reload = () => setGeneration((current) => current + 1);
  const user = useUser();
  // Eine ältere Version wird nur angesehen: Speichern machte sie zur neuesten.
  const readOnly = node.role === "view" || version !== undefined;
  const unsavedText = () => (version === undefined ? textDrafts.read(fileId) : null);
  const { opened, loadNewer } = useTextFile(fileId, generation, version, unsavedText, readOnly);
  const toCurrent = () => void navigate({ to: "/edit/$fileId", params: { fileId }, replace: true });
  const saveText = useRef<() => Promise<SaveOutcome>>(null);
  /** Was noch offen ist, steht danach unter „Versionen“; nach einem Konflikt fragt der Editor (conflict-dialog.tsx). */
  const beforeRestore = async () => {
    const outcome = (await saveText.current?.()) ?? "stored";
    if (outcome === "failed") throw ownFailure(m.text_page_not_restored());
    return outcome === "stored";
  };
  const page = useEditorPage({
    name: node.name,
    node,
    parentId: node.parentId,
    owned: node.role === "owner",
    beforeRestore,
    onRestored: version === undefined ? reload : toCurrent,
  });
  const store = useCallback(
    async (bytes: Uint8Array, over: string) => {
      await commands.saveOver(fileId, bytes, over);
      await refreshFiles(queryClient);
    },
    [commands, fileId, queryClient],
  );

  /** "Notiz (Kopie).md", or the next name that is free. */
  const createCopy = async (bytes: Uint8Array) => {
    const type = kindOf(node) === "md" ? "text/markdown" : "text/plain";
    for (let attempt = 1; attempt <= MAX_COPY_ATTEMPTS; attempt++) {
      const created = await page
        .createFile(copyName(node.name, attempt, m.text_page_copy_mark()), bytes, type)
        .catch((error: unknown) => {
          if (isApiFailure(error) && error.error.kind === "name_taken") return null;
          throw error;
        });
      if (created) return created;
    }
    throw ownFailure(m.text_page_no_copy_name());
  };

  const content = () => {
    if (opened.status === "loading") return <Loading />;
    if (opened.status === "error") return <Failure message={opened.message} />;
    return (
      <TextView
        // A reloaded or restored version is a new text: the editor starts over with it.
        key={`${fileId}:${generation}:${opened.count}`}
        file={opened.file}
        name={node.name}
        markdown={kindOf(node) === "md"}
        readOnly={readOnly}
        saveText={saveText}
        onStore={store}
        fileActions={version === undefined ? page.actions : withoutCopy(page.actions)}
        onRename={page.onRename}
        onReload={loadNewer}
        onCreateCopy={createCopy}
        // Ohne auf ein laufendes Speichern zu warten (use-leave-after-save.ts): Die Kopie hat alles, und was
        // bis dahin noch getippt würde, fehlte ihr.
        onOpenCopy={(id) => navigate({ to: "/edit/$fileId", params: { fileId: id }, ignoreBlocker: true })}
        onOpened={() => version === undefined && textDrafts.drop(fileId)}
        onSignedOut={(unsaved) => textDrafts.keep({ ...unsaved, userId: user.id, fileId, name: node.name })}
      />
    );
  };
  if (version === undefined)
    return (
      <>
        {content()}
        {page.dialogs}
      </>
    );
  return (
    <div className="flex h-full flex-col">
      <VersionBar file={node} number={version} />
      <div className="min-h-0 flex-1">{content()}</div>
      {page.dialogs}
    </div>
  );
};
