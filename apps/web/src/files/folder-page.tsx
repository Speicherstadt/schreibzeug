import type { BlankFormat } from "@schreibzeug/files-api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, FilePlus2, FolderPlus, Upload } from "lucide-react";
import { useRef, useState } from "react";
import { messageOf } from "../api/client";
import { rootLabel, useFiles } from "../api/context";
import { refreshFiles, useFileMutation } from "../api/files";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { MenuButton } from "../ui/menu";
import { DROP_LOOK, useDropTarget } from "./drag-move";
import { FileBadge } from "./file-badge";
import { NameDialog } from "./name-dialog";
import { NEW_FILE_GROUPS, NEW_FILES } from "./new-files";
import { NodeActions } from "./node-actions";
import { NodeTable } from "./node-table";
import { PageHeader, PageMessage } from "./page";
import { TemplateDialog } from "./template-dialog";
import { type UploadState, useUpload } from "./use-upload";

type Creating = "folder" | "template" | BlankFormat | null;

/** A link of the path; in one's own files, dragged rows can be dropped on it (drag-move.tsx). */
const PathLink = ({
  folderId,
  own,
  className,
  children,
}: {
  folderId: string | null;
  own: boolean;
  className: string;
  children: string;
}) => {
  const drop = useDropTarget(folderId, () => own);
  const look = `${className} rounded-sm ${DROP_LOOK}`;
  return folderId === null ? (
    <Link to="/" className={look} {...drop}>
      {children}
    </Link>
  ) : (
    <Link to="/folders/$folderId" params={{ folderId }} className={look} {...drop}>
      {children}
    </Link>
  );
};

/** The path from the top: the user's own files, or what was shared with them. */
const Breadcrumb = ({
  path,
  shared,
  root,
}: {
  path: { id: string; name: string }[];
  shared: boolean;
  root: string;
}) => (
  <nav
    aria-label={m.folder_page_path()}
    className="flex min-w-0 items-center gap-1 text-sm text-[var(--muted-foreground)]"
  >
    {shared ? (
      <Link to="/shared" className="shrink-0 text-inherit no-underline hover:text-[var(--foreground)]">
        {m.folder_page_shared_with_me()}
      </Link>
    ) : (
      <PathLink
        folderId={null}
        own
        className="shrink-0 text-inherit no-underline hover:text-[var(--foreground)]"
      >
        {root}
      </PathLink>
    )}
    {path.map((folder, index) => (
      <span key={folder.id} className="flex min-w-0 items-center gap-1">
        <ChevronRight size={14} className="shrink-0" aria-hidden />
        {index === path.length - 1 ? (
          <span aria-current="page" className="truncate font-medium text-[var(--foreground)]">
            {folder.name}
          </span>
        ) : (
          <PathLink
            folderId={folder.id}
            own={!shared}
            className="truncate text-inherit no-underline hover:text-[var(--foreground)]"
          >
            {folder.name}
          </PathLink>
        )}
      </span>
    ))}
  </nav>
);

/** The uploads the server refused, each with why, until they are dismissed. */
const UploadFailures = ({ failures, onDismiss }: { failures: string[]; onDismiss: () => void }) => (
  <div
    role="alert"
    className="flex items-start justify-between gap-3 rounded-md border border-red-300 px-3 py-2 text-sm text-red-700 dark:border-red-900 dark:text-red-300"
  >
    <ul className="m-0 list-none p-0">
      {failures.map((failure) => (
        <li key={failure}>{failure}</li>
      ))}
    </ul>
    <Button variant="ghost" onClick={onDismiss}>
      {m.common_close()}
    </Button>
  </div>
);

/** How many uploads are still running, and what the server refused. */
const UploadStatus = ({ state, onDismiss }: { state: UploadState; onDismiss: () => void }) => (
  <>
    {state.running > 0 && (
      <p role="status" className="m-0 text-sm text-[var(--muted-foreground)]">
        {state.running === 1
          ? m.folder_page_uploading_one()
          : m.folder_page_uploading_other({ count: String(state.running) })}
      </p>
    )}
    {state.failures.length > 0 && <UploadFailures failures={state.failures} onDismiss={onDismiss} />}
  </>
);

/** One folder: what is in it, and the ways to add to it (new folder, new document, upload, drop). */
export const FolderPage = ({ folderId }: { folderId: string | null }) => {
  const { queries, commands, info } = useFiles();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const listing = useQuery(queries.folder(folderId));
  const [creating, setCreating] = useState<Creating>(null);
  const picker = useRef<HTMLInputElement>(null);
  const { upload, state, dragging, dropZone, dismiss } = useUpload(folderId);
  const createFolder = useFileMutation((name: string) => commands.createFolder(folderId, name));
  const createFile = useFileMutation((format: BlankFormat, name: string) =>
    commands.createBlank(folderId, name, format),
  );

  const title = listing.data?.folder?.name ?? rootLabel(info);
  const role = listing.data?.folder?.role ?? "owner";
  // Someone who may only look adds nothing; the buttons wait for the listing to know.
  const canAdd = listing.data !== undefined && role !== "view";

  return (
    <section
      {...(canAdd ? dropZone : {})}
      className="relative flex min-h-full flex-col gap-4"
      aria-label={title}
    >
      <PageHeader title={title}>
        {canAdd && (
          <>
            <Button variant="outline" onClick={() => setCreating("folder")}>
              <FolderPlus size={15} />
              {m.folder_page_new_folder()}
            </Button>
            <MenuButton
              label={m.common_new()}
              variant="outline"
              align="right"
              groups={[
                ...NEW_FILE_GROUPS.map((group) =>
                  group.map((format) => ({
                    label: NEW_FILES[format].item,
                    icon: <FileBadge kind={format} size={22} />,
                    onSelect: () => setCreating(format),
                  })),
                ),
                [{ label: m.folder_page_from_template(), onSelect: () => setCreating("template") }],
              ]}
            >
              <FilePlus2 size={15} />
              {m.common_new()}
            </MenuButton>
            <Button variant="primary" onClick={() => picker.current?.click()}>
              <Upload size={15} />
              {m.folder_page_upload()}
            </Button>
            <input
              ref={picker}
              type="file"
              multiple
              data-testid="upload-input"
              className="sr-only"
              tabIndex={-1}
              aria-hidden
              onChange={(event) => {
                void upload([...(event.target.files ?? [])]);
                event.target.value = "";
              }}
            />
          </>
        )}
      </PageHeader>

      <UploadStatus state={state} onDismiss={dismiss} />

      {listing.isPending && <PageMessage>{m.folder_page_loading()}</PageMessage>}
      {listing.isError && <PageMessage tone="error">{messageOf(listing.error)}</PageMessage>}
      {listing.data && (
        <NodeTable
          // A folder of its own: a failure from the last one does not follow into it.
          key={folderId ?? ""}
          nodes={listing.data.children}
          actions={(node) => <NodeActions node={node} />}
          empty={m.folder_page_empty()}
          list="folder"
          selectable
          above={
            folderId && (
              <Breadcrumb path={listing.data.path} shared={role !== "owner"} root={rootLabel(info)} />
            )
          }
        />
      )}

      {dragging && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl border-2 border-dashed border-[var(--docx)] bg-[var(--docx-muted)]/80 text-sm font-medium text-[var(--docx)]">
          {m.folder_page_drop()}
        </div>
      )}

      <NameDialog
        open={creating === "folder"}
        title={m.folder_page_new_folder()}
        label={m.folder_page_folder_name()}
        initialName={m.folder_page_new_folder()}
        confirm={m.folder_page_create()}
        onSubmit={(name) => createFolder.mutateAsync([name])}
        onClose={() => setCreating(null)}
      />
      {(Object.keys(NEW_FILES) as BlankFormat[]).map((format) => (
        <NameDialog
          key={format}
          open={creating === format}
          title={NEW_FILES[format].title}
          label={NEW_FILES[format].label}
          initialName={NEW_FILES[format].name}
          confirm={m.folder_page_create_open()}
          onSubmit={async (name) => {
            const created = await createFile.mutateAsync([format, name]);
            await navigate({ to: "/edit/$fileId", params: { fileId: created.id } });
          }}
          onClose={() => setCreating(null)}
        />
      ))}
      <TemplateDialog
        open={creating === "template"}
        folderId={folderId}
        onCreated={async (fileId) => {
          await refreshFiles(queryClient);
          await navigate({ to: "/edit/$fileId", params: { fileId } });
        }}
        onClose={() => setCreating(null)}
      />
    </section>
  );
};
