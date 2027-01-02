import type { BlankFormat, FileNode } from "@schreibzeug/files-api";
import { type UseQueryResult, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ChevronRight, FilePlus2, FolderPlus, Upload } from "lucide-react";
import { type RefObject, useRef, useState } from "react";
import { messageOf } from "../api/client";
import { rootLabel, useFiles } from "../api/context";
import { useFileMutation } from "../api/files";
import { wasLost } from "../api/lost";
import { m } from "../paraglide/messages";
import { Button } from "../ui/button";
import { MenuButton } from "../ui/menu";
import type { Target } from "./bulk-actions";
import { DROP_LOOK, DragMoveProvider, useDropTarget } from "./drag-move";
import { FileBadge } from "./file-badge";
import { knownFolderName } from "./known-name";
import { NameDialog } from "./name-dialog";
import { NEW_FILE_GROUPS, NEW_FILES } from "./new-files";
import { NodeActions } from "./node-actions";
import { NodeTable } from "./node-table";
import { ListFailure, PageHeader } from "./page";
import { useListStatus } from "./page-status";
import { shortName, type TableContext } from "./table-notice";
import { TemplateDialog } from "./template-dialog";
import { fileNameFor } from "./templates";
import type { UploadFailure } from "./uploads";
import { useUpload } from "./use-upload";

type Creating = "folder" | "template" | BlankFormat | null;

/** Ein Ordner im Pfad; in den eigenen Dateien lassen sich gezogene Zeilen darauf ablegen (drag-move.tsx). */
const PathLink = ({
  folder: { id, name },
  shared,
  className,
}: {
  folder: Target;
  shared: boolean;
  className: string;
}) => {
  const drop = useDropTarget({ id, name }, () => !shared);
  const props = { className: `-mx-1 rounded-sm px-1 py-1 ${className} ${DROP_LOOK}`, ...drop };
  return id === null ? (
    <Link to={shared ? "/shared" : "/"} {...props}>
      {name}
    </Link>
  ) : (
    <Link to="/folders/$folderId" params={{ folderId: id }} {...props}>
      {name}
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
    <PathLink
      folder={{ id: null, name: shared ? m.folder_page_shared_with_me() : root }}
      shared={shared}
      className="shrink-0 text-inherit no-underline hover:text-[var(--foreground)]"
    />
    {path.map((folder, index) => (
      <span key={folder.id} className="flex min-w-0 items-center gap-1">
        <ChevronRight size={14} className="shrink-0" aria-hidden />
        {index === path.length - 1 ? (
          <span aria-current="page" className="truncate font-medium text-[var(--foreground)]">
            {folder.name}
          </span>
        ) : (
          <PathLink
            folder={folder}
            shared={shared}
            className="truncate text-inherit no-underline hover:text-[var(--foreground)]"
          />
        )}
      </span>
    ))}
  </nav>
);

/** The uploads the server refused, each with why, until they are dismissed. */
const UploadFailures = ({
  failures,
  onDismiss,
}: {
  failures: readonly UploadFailure[];
  onDismiss: () => void;
}) => (
  <div
    role="alert"
    className="flex items-start justify-between gap-3 rounded-md border border-[var(--danger)] px-3 py-2 text-sm text-[var(--danger)]"
  >
    <ul className="m-0 list-none p-0">
      {failures.map(({ id, name, reason }) => (
        <li key={id}>{`${name}: ${reason}`}</li>
      ))}
    </ul>
    <Button variant="ghost" onClick={onDismiss}>
      {m.common_close()}
    </Button>
  </div>
);

const uploadingText = (running: number): string => {
  if (running === 0) return "";
  return running === 1
    ? m.folder_page_uploading_one()
    : m.folder_page_uploading_other({ count: String(running) });
};

/** Sagt an, dass der Ordner lädt, leer ist oder etwas hochlädt; das Letzte kommt zurück, die Seite zeigt es auch. */
const useFolderStatus = (
  listing: UseQueryResult<{ children: readonly unknown[] }>,
  running: number,
): string => {
  const uploading = uploadingText(running);
  useListStatus(
    {
      isPending: listing.isPending,
      isFetching: listing.isFetching,
      fetchStatus: listing.fetchStatus,
      error: listing.error,
      data: listing.data?.children,
    },
    { loading: m.folder_page_loading(), empty: m.folder_page_empty(), busy: uploading },
  );
  return uploading;
};

/** Was der Ordner Neues bekommt; der Dialog schließt mit der Antwort, nicht erst mit der neuen Liste. */
const useCreate = (folderId: string | null) => {
  const { commands } = useFiles();
  const atOnce = { waitForLists: false };
  return {
    createFolder: useFileMutation((name: string) => commands.createFolder(folderId, name), atOnce),
    createFile: useFileMutation(
      (format: BlankFormat, name: string) => commands.createBlank(folderId, name, format),
      atOnce,
    ),
    uploadFile: useFileMutation((file: File) => commands.upload(folderId, file), atOnce),
  };
};

/**
 * Die Dialoge für Neues im Ordner. Kommt die Antwort erst nach „Abbrechen“, öffnet sich nichts mehr, und woran
 * es scheiterte, steht über der Liste.
 */
const CreateDialogs = ({
  creating,
  folderId,
  messages,
  onClose,
}: {
  creating: Creating;
  folderId: string | null;
  messages: RefObject<TableContext | null>;
  onClose: () => void;
}) => {
  const navigate = useNavigate();
  const { createFolder, createFile, uploadFile } = useCreate(folderId);
  /** Die Liste beim Absenden: Ist sie beim Scheitern verlassen, meldet es die nächste (missed-failures.ts). */
  const sentFrom = useRef<TableContext>(null);
  const edit = (fileId: string) => navigate({ to: "/edit/$fileId", params: { fileId } });
  /** Gelingt es, gilt eine Meldung nicht mehr, die beim Absenden schon dastand. */
  const settling = async (making: Promise<FileNode>, isOpen: () => boolean): Promise<FileNode> => {
    const table = messages.current;
    sentFrom.current = table;
    const made = await making;
    // Ist der Dialog zu, zeigt nur noch die neue Zeile, dass es geklappt hat.
    if (isOpen()) table?.succeeded();
    else table?.announce({ look: "shown", text: m.node_actions_copied({ name: shortName(made.name) }) });
    return made;
  };
  const reportLate = (failure: unknown, name: string) =>
    sentFrom.current?.announce({
      look: "error",
      text: wasLost(failure)
        ? m.folder_page_create_unsure({ name: shortName(name) })
        : m.folder_page_create_failed({ name: shortName(name), reason: messageOf(failure) }),
    });
  return (
    <>
      <NameDialog
        open={creating === "folder"}
        title={m.folder_page_new_folder()}
        label={m.folder_page_folder_name()}
        initialName={m.folder_page_new_folder()}
        confirm={m.folder_page_create()}
        onSubmit={(name, isOpen) => settling(createFolder.mutateAsync([name]), isOpen)}
        onLateFailure={reportLate}
        onClose={onClose}
      />
      {(Object.keys(NEW_FILES) as BlankFormat[]).map((format) => (
        <NameDialog
          key={format}
          open={creating === format}
          title={NEW_FILES[format].title}
          label={NEW_FILES[format].label}
          initialName={NEW_FILES[format].name}
          confirm={m.folder_page_create_open()}
          onSubmit={async (name, isOpen) => {
            const created = await settling(createFile.mutateAsync([format, name]), isOpen);
            if (isOpen()) await edit(created.id);
          }}
          // Wie die Datei hieße: Der Server hängt die Endung an.
          onLateFailure={(failure, name) => reportLate(failure, fileNameFor(name, format))}
          onClose={onClose}
        />
      ))}
      <TemplateDialog
        open={creating === "template"}
        // Erst laden: Was dabei scheitert, ging nicht hinaus und hat sicher nichts angelegt (api/lost.ts).
        create={(load, isOpen) =>
          settling(
            load().then((file) => uploadFile.mutateAsync([file])),
            isOpen,
          )
        }
        onCreated={async (fileId, isOpen) => {
          if (isOpen) await edit(fileId);
        }}
        onLateFailure={reportLate}
        onClose={onClose}
      />
    </>
  );
};

/**
 * Der Name des Ordners aus der neuesten Liste, die ihn zeigt, auch wenn er noch lädt oder nicht aufgeht: Seine
 * eigene Antwort im Cache kann älter sein als ein Umbenennen. Kennt ihn keine, „Ordner“, nicht die eigenen Dateien.
 */
const useFolderTitle = (folderId: string | null): string => {
  const { info } = useFiles();
  const client = useQueryClient();
  if (folderId === null) return rootLabel(info);
  return knownFolderName(client, folderId) ?? m.file_badge_folder();
};

/** One folder: what is in it, and the ways to add to it (new folder, new document, upload, drop). */
export const FolderPage = ({ folderId }: { folderId: string | null }) => {
  const { queries, info } = useFiles();
  const listing = useQuery(queries.folder(folderId));
  const [creating, setCreating] = useState<Creating>(null);
  const picker = useRef<HTMLInputElement>(null);
  const { upload, running, failures, dragging, dropZone, dismiss } = useUpload(folderId);
  const messages = useRef<TableContext>(null);

  const uploading = useFolderStatus(listing, running);

  const title = useFolderTitle(folderId);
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

      <DragMoveProvider nodes={listing.data?.children ?? []} messages={messages}>
        {folderId && listing.data && (
          <Breadcrumb path={listing.data.path} shared={role !== "owner"} root={rootLabel(info)} />
        )}

        {uploading && <p className="m-0 text-sm text-[var(--muted-foreground)]">{uploading}</p>}
        {failures.length > 0 && <UploadFailures failures={failures} onDismiss={dismiss} />}

        <ListFailure query={listing} loading={m.folder_page_loading()} />
        {listing.data && (
          <NodeTable
            // Jeder Ordner hat seine eigenen Meldungen; nur was erst nach dem Verlassen scheitert, kommt mit
            // (missed-failures.ts).
            key={folderId ?? ""}
            nodes={listing.data.children}
            actions={(node) => <NodeActions node={node} />}
            empty={m.folder_page_empty()}
            list="folder"
            messages={messages}
            selectable
          />
        )}
      </DragMoveProvider>

      {dragging && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center rounded-xl border-2 border-dashed border-[var(--docx)] bg-[var(--docx-muted)]/80 text-sm font-medium text-[var(--docx)]">
          {m.folder_page_drop()}
        </div>
      )}

      <CreateDialogs
        creating={creating}
        folderId={folderId}
        messages={messages}
        onClose={() => setCreating(null)}
      />
    </section>
  );
};
