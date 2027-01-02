import type { PdfEditor } from "@schreibzeug/editor-core";
import type { SignatureRequest } from "@schreibzeug/files-api";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { isLost, messageOf, ownFailure } from "../api/client";
import { useFiles } from "../api/context";
import { askNow } from "../api/files";
import { sentOnline } from "../api/lost";
import { useEmbed } from "../embed/bridge";
import { downloadBytes } from "../lib/download";
import { m } from "../paraglide/messages";
import { shownFor } from "../ui/use-notice";
import { MIME } from "./opened-file";
import { type Announcement, type Prepared, RequestDialog } from "./signature-request-dialog";
import type { RequestInput } from "./signature-request-form";
import { requestsKey } from "./signature-request-log";
import { pagesOf } from "./signed-pages";
import { useSettledNotice } from "./use-settled-notice";

export type SignatureRequestsHandle = {
  /** „Unterschriften anfordern …“; null, wo es das nicht gibt (lokal, ohne Eigentum, ohne Ansicht). */
  open: (() => void) | null;
  dialog: ReactNode;
};

/** Ein Vorgang, der angelegt wird: die Eingaben und das vorbereitete Formular, aus dem sie kommen. */
type Creation = { input: RequestInput; prepared: Prepared };

/** Solange der Mailserver noch nicht geantwortet hat, fragt der Dialog so oft nach. */
const MAIL_POLL_MS = 2_000;

const CREATE_KEY = ["files", "signature-requests", "create"];

/**
 * Unterschriften für das offene PDF anfordern (docs/internals/pdf-signatures.md, „Signatures from others“): nur auf einem
 * Server und nur für den Eigentümer der Datei, wie Links. Ungespeicherte Änderungen werden vorher
 * gespeichert; der Vorgang friert die gespeicherte Version ein, deren Seiten der Dialog zeigt.
 */
export const useSignatureRequests = ({
  fileId,
  name,
  editor,
  unsaved,
  unseen,
  save,
}: {
  fileId: string | undefined;
  name: string;
  editor: PdfEditor | null;
  unsaved: boolean;
  /** Warum die neueste Version Seiten haben kann, die der Editor nicht zeigt; null, wenn er sie zeigt. */
  unseen: string | null;
  save: () => Promise<boolean>;
}): SignatureRequestsHandle => {
  const { info, queries, signatureRequests: api } = useFiles();
  const node = useQuery({ ...queries.node(fileId ?? ""), enabled: Boolean(fileId) });
  const [opened, setOpened] = useState(false);
  const [prepared, setPrepared] = useState<Prepared | null>(null);
  // Was eben geschah, für die Live-Region des Dialogs.
  const [notice, setNotice] = useAnnouncement();
  const owner = info.mode === "server" && node.data?.role === "owner";
  const { requests, refresh, retryList } = useRequestList(fileId, opened);
  // Ging nur die Antwort verloren, hat der Server es trotzdem getan: Die Liste zeigt, was gilt. Nicht darauf
  // warten, sonst käme die Meldung erst nach den Versuchen der Liste.
  const refreshAfterFailure = () => void refresh();
  useSettledNotice(requests.data, setNotice);

  const prepare = usePrepare({ fileId, unsaved, unseen, save });
  const create = useCreate({
    fileId,
    prepared,
    onStart: () => setNotice(null),
    onCreated: async (inForm, created) => {
      // Neben einem neuen Formular hieße „angelegt“, dieses sei es; die Liste zeigt den Vorgang danach.
      if (inForm) {
        setPrepared(null);
        setNotice(createdNotice(created));
      }
      await refresh();
    },
    onFailed: refreshAfterFailure,
  });
  const cancel = useCancel({ requests: requests.data, announce: setNotice, refresh });
  const mailAgain = useMailAgain({ announce: setNotice, refresh });
  const download = useMutation({
    mutationFn: async (request: SignatureRequest) =>
      downloadBytes(await api.content(request.id), name, MIME.pdf),
  });
  // Was vorher scheiterte, soll nach dem nächsten Schritt nicht mehr dastehen. Was noch läuft, etwa ein
  // Abbruch, behält seine Anzeige und meldet sich, wenn es scheitert.
  const steps = [prepare, create, cancel, mailAgain, download];
  const resetFailures = () => {
    for (const step of steps) if (step.isError) step.reset();
  };
  // Dasselbe in der Liste, auch für die alte Ansage.
  const clearStand = () => {
    resetFailures();
    setNotice(null);
    retryList();
  };

  if (!fileId || !owner || !editor) return { open: null, dialog: null };
  // Der Fehler der Liste gehört nicht ins Formular und pausiert, solange ein Schritt läuft: Scheitert auch
  // der, wird die Meldung neu eingehängt und angesagt, obwohl ihr Text derselbe ist.
  // Nur neben einer Liste von vorhin; fehlt sie ganz, steht der Grund an ihrer Stelle.
  const showsListError = !prepared && requests.data && !steps.some((step) => step.isPending);
  const listError = showsListError ? requests.error : null;
  // Im Formular steht nur, was es selbst betrifft; der Rest steht in der Liste, sobald man zurück ist.
  const failure = prepared
    ? create.failure
    : (stepFailure({ prepare, cancel, mailAgain, download }) ??
      create.failure ??
      (listError && messageOf(listError)));
  return {
    // Jedes Öffnen fragt neu: Inzwischen kann jemand unterschrieben haben.
    open: () => {
      setOpened(true);
      setNotice(null);
      resetFailures();
      void refresh();
    },
    dialog: (
      <RequestDialog
        open={opened}
        requests={requests}
        prepared={prepared}
        preparing={prepare.isPending}
        creating={create.sending}
        failure={failure}
        notice={notice}
        editor={editor}
        onStart={() => {
          clearStand();
          // Am Aufruf, nicht an der Mutation: Ist der Dialog zu (`reset`), öffnet sich das Formular nicht mehr.
          prepare.mutate(undefined, { onSuccess: setPrepared });
        }}
        onCreate={(input) => prepared && create.start({ input, prepared })}
        onBack={() => setPrepared(null)}
        onCancelRequest={(request) => {
          clearStand();
          cancel.mutate(request);
        }}
        cancelling={cancel.isPending ? (cancel.variables?.id ?? null) : null}
        onDownload={(request) => {
          clearStand();
          download.mutate(request);
        }}
        downloading={download.isPending ? (download.variables?.id ?? null) : null}
        onMailAgain={(request, at) => {
          clearStand();
          mailAgain.mutate({ request, at });
        }}
        mailingAgain={mailAgain.to}
        onNotice={setNotice}
        onClose={() => {
          setOpened(false);
          setPrepared(null);
          prepare.reset();
        }}
      />
    ),
  };
};

/** „Angelegt“, und was jetzt mit den Links geschieht. */
const createdNotice = ({ signers }: SignatureRequest): string => {
  if (signers.every(({ mail }) => mail === null)) return m.signature_request_dialog_created();
  return signers.every(({ mail }) => mail !== null)
    ? m.signature_request_dialog_created_mail()
    : m.signature_request_dialog_created_both();
};

/**
 * Die erste Meldung, mit dem Schritt davor, wo daneben schon ein anderer gelungen sein kann: „nicht
 * erreichbar“ allein bezöge man sonst auf den.
 */
const firstFailure = (steps: [Error | null, ((input: { reason: string }) => string)?][]): string | null => {
  const [error, say] = steps.find(([failed]) => failed) ?? [];
  if (!error) return null;
  return say ? say({ reason: messageOf(error) }) : messageOf(error);
};

/** Was in der Liste zuletzt scheiterte. */
const stepFailure = (
  steps: Record<"prepare" | "cancel" | "mailAgain" | "download", { error: Error | null }>,
) =>
  firstFailure([
    [steps.prepare.error],
    [steps.cancel.error, m.signature_request_dialog_cancel_failed],
    [steps.mailAgain.error, m.signature_request_dialog_mail_failed],
    [steps.download.error, m.signature_request_dialog_download_failed],
  ]);

/** Die Vorgänge der Datei, solange der Dialog offen ist. */
const useRequestList = (openFile: string | undefined, opened: boolean) => {
  const fileId = openFile ?? "";
  const { signatureRequests: api } = useFiles();
  const queryClient = useQueryClient();
  const requests = useQuery({
    queryKey: requestsKey(fileId),
    queryFn: () => api.list(fileId),
    enabled: opened && Boolean(fileId),
    // Zurück aus dem Tab, in dem jemand an diesem Gerät unterschrieben hat (docs/internals/pdf-signatures.md, „Signing on
    // this device“): auch vor Ablauf der staleTime neu laden, sonst steht dort noch „Offen“.
    refetchOnWindowFocus: "always",
    refetchInterval: ({ state }) =>
      state.data?.some(({ signers }) => signers.some(({ mail }) => mail === "sending"))
        ? MAIL_POLL_MS
        : false,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: requestsKey(fileId) });
  // Scheiterte auch die Liste, soll ihre Meldung nicht wiederkommen, wenn der Server längst wieder da ist.
  const retryList = () => {
    if (requests.isError) void refresh();
  };
  return { requests, refresh, retryList };
};

/**
 * Bereitet einen neuen Vorgang vor: speichert, was noch nicht gespeichert ist, und liest die Seiten der
 * gespeicherten Version, die der Vorgang einfriert.
 */
const usePrepare = ({
  fileId,
  unsaved,
  unseen,
  save,
}: {
  fileId: string | undefined;
  unsaved: boolean;
  unseen: string | null;
  save: () => Promise<boolean>;
}) => {
  const { queries, commands } = useFiles();
  const queryClient = useQueryClient();
  const unseenNow = useRef(unseen);
  unseenNow.current = unseen;
  return useMutation({
    mutationFn: async (): Promise<Prepared> => {
      if (!fileId) throw ownFailure(m.use_signature_requests_no_file());
      if (unsaved && !(await save())) throw ownFailure(m.use_signature_requests_not_saved());
      const current = await askNow(queryClient, queries.node(fileId));
      const version = current.version ?? 1;
      const bytes = await commands.content(fileId, version);
      // Zuletzt, denn auch während der Anfragen kann sie ersetzt worden sein. Kommt das erst danach, lehnt der Server
      // den Vorgang ab, weil `version` nicht mehr die neueste ist.
      if (unseenNow.current !== null) throw ownFailure(unseenNow.current);
      return { version, pages: await pagesOf(bytes) };
    },
  });
};

/**
 * Bricht einen Vorgang ab. Ging nur die Antwort verloren, weiß es die neu geladene Liste: Dann ist er
 * abgebrochen, und das wird gesagt, nicht dass der Server nicht erreichbar war.
 */
const useCancel = ({
  requests,
  announce,
  refresh,
}: {
  requests: SignatureRequest[] | undefined;
  announce: (text: string) => void;
  refresh: () => Promise<void>;
}) => {
  const { signatureRequests: api } = useFiles();
  const cancel = useMutation({
    mutationFn: (request: SignatureRequest) => api.cancel(request.id),
    onSuccess: async () => {
      announce(m.signature_request_dialog_cancelled());
      await refresh();
    },
    onError: () => void refresh(),
  });
  const done =
    cancel.isError &&
    Boolean(requests?.some(({ id, status }) => id === cancel.variables.id && status === "cancelled"));
  useEffect(() => {
    if (done) announce(m.signature_request_dialog_cancelled());
  }, [done, announce]);
  return { ...cancel, error: done ? null : cancel.error };
};

/** Verschickt den Link einer Person noch einmal; `to` ist sie, solange die Anfrage läuft. */
const useMailAgain = ({
  announce,
  refresh,
}: {
  announce: (text: string) => void;
  refresh: () => Promise<void>;
}) => {
  const { signatureRequests: api } = useFiles();
  const again = useMutation({
    mutationFn: ({ request, at }: { request: SignatureRequest; at: number }) => api.mailAgain(request.id, at),
    onSuccess: async (_, { request, at }) => {
      announce(m.signature_request_dialog_mail_again({ name: request.signers[at]?.name ?? "" }));
      await refresh();
    },
    onError: () => void refresh(),
  });
  const { isPending, variables } = again;
  return { ...again, to: isPending ? { id: variables.request.id, at: variables.at } : null };
};

/**
 * Legt einen Vorgang an, aus einem Formular nur einen, wie oft man auch klickt. Ist beim Senden schon ein
 * anderes Formular offen (`prepared`), sperrt und schließt die Antwort es nicht.
 */
const useCreate = ({
  fileId,
  prepared,
  onStart,
  onCreated,
  onFailed,
}: {
  fileId: string | undefined;
  prepared: Prepared | null;
  onStart: () => void;
  /** `inForm`: Das Formular dieses Vorgangs ist noch offen, oder keines. */
  onCreated: (inForm: boolean, created: SignatureRequest) => Promise<void>;
  onFailed: () => void;
}) => {
  const { signatureRequests: api } = useFiles();
  const embed = useEmbed();
  const queryClient = useQueryClient();
  // Das Formular, bei dem eine Antwort verloren ging: Ein zweiter Versuch legte einen zweiten Vorgang mit
  // eigenen Links an, also erst in der Liste nachsehen.
  const [unsure, setUnsure] = useState<Prepared | null>(null);
  const shown = useRef(prepared);
  useEffect(() => {
    shown.current = prepared;
  }, [prepared]);
  const create = useMutation({
    mutationKey: CREATE_KEY,
    mutationFn: ({ input, prepared: { version } }: Creation) =>
      api.create(fileId ?? "", { ...input, version }),
    onMutate: sentOnline,
    onSuccess: (created, creation) => {
      // Eingebettet verschickt Kontext die Links; hinaus geht nur die Id, die Links liest sein Server.
      embed.post({ source: "schreibzeug", type: "signature-request", id: created.id });
      return onCreated(shown.current === null || shown.current === creation.prepared, created);
    },
    onError: (error, creation, online) => {
      if (online && isLost(error)) setUnsure(creation.prepared);
      onFailed();
    },
  });
  const start = (creation: Creation) => {
    // `isMutating` gilt sofort, `isPending` erst nach dem nächsten Rendern: für den zweiten Klick zu spät.
    const sending = queryClient.isMutating({
      mutationKey: CREATE_KEY,
      predicate: ({ state }) => (state.variables as Creation | undefined)?.prepared === creation.prepared,
    });
    if (sending) return;
    onStart();
    create.mutate(creation);
  };
  const from = create.variables?.prepared;
  const lost = create.error && unsure === from && isLost(create.error);
  const message = lost ? m.signature_request_dialog_create_lost() : create.error && messageOf(create.error);
  return {
    ...create,
    /** Ob das offene Formular gerade gesendet wird. */
    sending: create.isPending && from === prepared,
    /** Im Formular nur, was aus ihm kam. */
    failure: prepared === null || from === prepared ? message : null,
    start,
  };
};

/**
 * Eine Ansage für die Live-Region: Sie läuft ab, sobald man sie lesen konnte (sonst stünde ein alter Stand
 * über dem Formular), lässt sich leeren, und jede neue hat einen eigenen Schlüssel, damit derselbe
 * Text ein zweites Mal angesagt wird.
 */
const useAnnouncement = (durationMs = 6000) => {
  const [notice, setNotice] = useState<Announcement | null>(null);
  const count = useRef(0);
  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(() => setNotice(null), shownFor(notice.text, durationMs));
    return () => clearTimeout(timer);
  }, [notice, durationMs]);
  const announce = useCallback((text: string | null) => {
    count.current += 1;
    setNotice(text ? { text, id: count.current } : null);
  }, []);
  return [notice, announce] as const;
};
