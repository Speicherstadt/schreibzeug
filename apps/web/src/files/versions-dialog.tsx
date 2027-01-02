import type { FileNode, FileVersion } from "@schreibzeug/files-api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useLocation } from "@tanstack/react-router";
import { Download, Eye, Pin, PinOff, RotateCcw } from "lucide-react";
import { messageOf } from "../api/client";
import { useFiles } from "../api/context";
import { useFileMutation } from "../api/files";
import { formatDayTime, formatSize } from "../lib/format";
import { m } from "../paraglide/messages";
import { Button, buttonClass, TOUCH_SIZE } from "../ui/button";
import { Dialog } from "../ui/dialog";
import { NotLoaded } from "../ui/not-loaded";
import { StaleList } from "../ui/stale-list";
import { useShown } from "../ui/use-shown";
import { authorLabel, versionParamOf } from "./version-view";

export type VersionsDialogProps = {
  file: FileNode;
  open: boolean;
  onClose: () => void;
  /**
   * Läuft vor dem Wiederherstellen, etwa um Offenes zu speichern. `false`: Es unterbleibt, weil jetzt etwas anderes
   * fragt; ein Fehler steht unter der Liste.
   */
  beforeRestore?: (() => Promise<boolean>) | undefined;
  /** After a restore, e.g. to open the restored content in the editor. */
  onRestored?: (file: FileNode) => void;
};

/**
 * The saved states of a file, newest first: download any, make an older one the newest again, keep
 * one so that thinning out the older versions never drops it. Dazu je Version, wer sie gespeichert
 * hat, und „Ansehen“ im Editor, ohne etwas zu ändern.
 */
export const VersionsDialog = ({ file, open, onClose, beforeRestore, onRestored }: VersionsDialogProps) => (
  <Dialog open={open} title={m.versions_dialog_title({ name: file.name })} onClose={onClose}>
    {open && (
      <VersionList
        file={file}
        onClose={onClose}
        beforeRestore={beforeRestore}
        {...(onRestored ? { onRestored } : {})}
      />
    )}
  </Dialog>
);

/** Ein Link, der wie die Knöpfe daneben aussieht, mit demselben Fokusring. */
const ICON_LINK = `${buttonClass("ghost")} ${TOUCH_SIZE}`;

const VersionList = ({ file, onClose, beforeRestore, onRestored }: Omit<VersionsDialogProps, "open">) => {
  const { queries, commands } = useFiles();
  const versions = useQuery(queries.versions(file.id));
  const shown = useShownVersion(file.id);
  const stillShown = useShown();
  const restore = useFileMutation(async (number: number) => {
    const isReady = (await beforeRestore?.()) ?? true;
    if (isReady) return commands.restoreVersion(file.id, number);
    // Gleich, nicht erst mit den neuen Listen: Über diesem Dialog steht schon der, der fragt.
    if (stillShown.current) onClose();
    return null;
  });
  const client = useQueryClient();
  const keep = useMutation({
    mutationFn: ([number, kept]: [number, boolean]) => commands.keepVersion(file.id, number, kept),
    onSuccess: () => client.invalidateQueries({ queryKey: queries.versions(file.id).queryKey }),
    // Hier nicht darauf warten: Ist der Server weg, käme die Meldung erst nach den Versuchen der Liste.
    onError: () => {
      void client.invalidateQueries({ queryKey: queries.versions(file.id).queryKey });
    },
  });
  // Nur eine Aktion zugleich, sonst ginge der Fehler der ersten verloren.
  const busy = keep.isPending || restore.isPending;

  if (!versions.data)
    return (
      <NotLoaded query={versions}>
        <p className="m-0 text-sm text-[var(--muted-foreground)]">{m.versions_dialog_loading()}</p>
      </NotLoaded>
    );

  return (
    <div className="flex flex-col gap-3">
      <StaleList query={versions} />
      <ol
        // Die Liste schneidet ab, was über sie hinausragt: rechts 4 px Platz für den Fokusring, am Handy links
        // dazu für „Ansehen“. Dort geht die Unterkante durch die Knöpfe der vierten Version, damit man sieht,
        // dass es weitergeht.
        className="m-0 -mr-1 flex max-h-80 scroll-py-1 list-none flex-col overflow-y-auto p-0 pr-1 max-sm:-ml-4.5 max-sm:max-h-90 max-sm:pl-4.5"
        aria-label={m.versions_dialog_list()}
      >
        {versions.data.map((version) => {
          const current = version.number === file.version;
          return (
            <li
              key={version.id}
              data-version={version.number}
              className="flex items-center gap-3 border-b border-[var(--border)] py-2 last:border-b-0 max-sm:flex-wrap max-sm:gap-x-1 max-sm:gap-y-0"
            >
              <VersionSummary version={version} current={current} shown={version.number === shown} />
              <VersionLinks
                file={file}
                number={version.number}
                shown={version.number === shown}
                onView={onClose}
              />
              {file.role !== "view" && (
                <Button
                  variant="ghost"
                  className={TOUCH_SIZE}
                  aria-label={
                    version.kept
                      ? m.versions_dialog_unkeep({ number: String(version.number) })
                      : m.versions_dialog_keep({ number: String(version.number) })
                  }
                  aria-pressed={version.kept}
                  busy={busy}
                  onClick={() => {
                    restore.reset();
                    keep.mutate([version.number, !version.kept]);
                  }}
                >
                  {version.kept ? <PinOff size={15} /> : <Pin size={15} />}
                </Button>
              )}
              {!current && file.role !== "view" && (
                <Button
                  variant="ghost"
                  className={TOUCH_SIZE}
                  aria-label={m.versions_dialog_restore({ number: String(version.number) })}
                  busy={busy}
                  onClick={() => {
                    keep.reset();
                    restore.mutateAsync([version.number]).then(
                      (restored) => {
                        if (restored) onRestored?.(restored);
                        if (stillShown.current) onClose();
                      },
                      // Steht als `restore.error` unter der Liste.
                      () => {},
                    );
                  }}
                >
                  <RotateCcw size={15} />
                </Button>
              )}
            </li>
          );
        })}
      </ol>
      {(restore.isError || keep.isError) && (
        <p role="alert" className="m-0 text-sm text-[var(--danger)]">
          {messageOf(restore.error ?? keep.error)}
        </p>
      )}
      {file.role !== "view" && (
        <p className="m-0 text-xs text-[var(--muted-foreground)]">{m.versions_dialog_hint()}</p>
      )}
    </div>
  );
};

/** Die ältere Version, die der Editor hinter dem Dialog gerade zeigt (`/edit/:id?version=n`). */
const useShownVersion = (fileId: string): number | undefined =>
  versionParamOf(
    useLocation({
      select: (location) => (location.pathname.endsWith(`/edit/${fileId}`) ? location.searchStr : ""),
    }),
  );

/** Nummer, Kennzeichen „aktuell“, „angezeigt“ und „behalten“, darunter Zeitpunkt, Autor und Größe. */
const VersionSummary = ({
  version,
  current,
  shown,
}: {
  version: FileVersion;
  current: boolean;
  shown: boolean;
}) => (
  // Auf dem Handy eine Zeile für sich, die Knöpfe darunter.
  <span className="flex min-w-0 flex-1 flex-col max-sm:basis-full">
    <span className="text-sm font-medium">
      {m.versions_dialog_version({ number: String(version.number) })}
      {[
        current && m.versions_dialog_current(),
        shown && m.versions_dialog_shown(),
        version.kept && m.versions_dialog_kept(),
      ]
        .filter((mark) => typeof mark === "string")
        .map((mark) => (
          <span key={mark} className="ml-2 text-xs font-normal text-[var(--muted-foreground)]">
            {mark}
          </span>
        ))}
    </span>
    {/* Teile ohne Umbruch in sich („1,8 KB“), umgebrochen wird zwischen ihnen; nur ein langer Name bricht auch um. */}
    <span className="flex flex-wrap gap-x-1 text-xs text-[var(--muted-foreground)]">
      {[formatDayTime(version.createdAt), authorLabel(version.author), formatSize(version.size)]
        .filter((part) => part !== null)
        .map((part, index) => (
          <span key={part} className="min-w-0 [overflow-wrap:anywhere]">
            {/* Geschützt, damit der Punkt nicht allein in einer Zeile steht. */}
            {index > 0 && "·\u00a0"}
            {part}
          </span>
        ))}
    </span>
  </span>
);

/**
 * Ansehen im Editor (schließt den Dialog; für die aktuelle Version leitet die Edit-Seite auf den
 * Editor wie sonst um, auch wenn die Liste hier nicht mehr frisch ist) und Herunterladen: für alle,
 * die die Datei sehen.
 */
const VersionLinks = ({
  file,
  number,
  shown,
  onView,
}: {
  file: FileNode;
  number: number;
  shown: boolean;
  onView: () => void;
}) => {
  const { commands } = useFiles();
  return (
    <>
      <Link
        to="/edit/$fileId"
        params={{ fileId: file.id }}
        search={{ version: number }}
        onClick={onView}
        aria-label={m.versions_dialog_view({ number: String(number) })}
        {...(shown ? { "aria-current": "page" as const } : {})}
        // Am Handy steht das Symbol unter dem Anfang des Textes.
        className={`${ICON_LINK} max-sm:-ml-3.5`}
      >
        <Eye size={15} />
      </Link>
      <a
        href={commands.contentUrl(file.id, number)}
        download={file.name}
        aria-label={m.versions_dialog_download({ number: String(number) })}
        className={ICON_LINK}
      >
        <Download size={15} />
      </a>
    </>
  );
};
