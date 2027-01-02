import { type ImageStore, type JoinOptions, joinSession } from "@schreibzeug/editor-core";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { isApiFailure, messageOf } from "../api/client";
import { type Files, useFiles } from "../api/context";
import type { OpenedFile } from "./opened-file";

/** The file's images on the server: stored on insertion, loaded by everyone from the same URL. */
const imageStore = ({ commands, mediaUrl }: Files, fileId: string): ImageStore => ({
  upload: async (bytes) => {
    const { name } = await commands.addImage(fileId, bytes);
    return { name, url: mediaUrl(fileId, name) };
  },
});

export type SessionFile =
  | { status: "loading" }
  | { status: "error"; message: string }
  | {
      status: "ready";
      file: OpenedFile & { parentId: string | null; owned: boolean };
      /** Seit sie offen ist, darf die Person die Datei nicht mehr öffnen, oder es gibt sie nicht mehr. */
      noAccess: boolean;
      /** Jemand hat diese Version an die Stelle der offenen gesetzt, etwa signiert oder wiederhergestellt. */
      replacedBy: number | undefined;
    };

type CreateSocket = NonNullable<JoinOptions["createSocket"]>;

/**
 * Ein Socket zum Relay, der `changed` ruft, wenn die Verbindung steht oder endet. Das Relay schließt sie,
 * sobald sich die Rechte ändern (apps/server collab/hub.ts `revalidate`); geschah das ohne Netz, lässt es
 * die Person danach nur noch zusehen, ohne dass die Engine es erfährt.
 */
const watchedSocket =
  (changed: () => void): CreateSocket =>
  (url) => {
    const socket = new WebSocket(url);
    // Erst nach der Rückgabe setzt `joinSession` seine Handler; das Ereignis geht unverändert an sie weiter.
    // Nicht mit addEventListener: Der WebSocket der Demo (demo/page-socket.ts) kennt es nicht.
    queueMicrotask(() => {
      const { onclose } = socket;
      socket.onopen = changed;
      socket.onclose = (event) => {
        changed();
        onclose?.call(socket, event);
      };
    });
    return socket as unknown as ReturnType<CreateSocket>;
  };

/** Unser Server kennt die Datei für diese Person nicht; ein 404 eines Proxys davor zählt nicht. */
const isGone = (error: unknown) => isApiFailure(error) && error.error.kind === "not_found";

/**
 * Joins the file's editing session and loads the version it started from: everyone in a session
 * opens the same bytes and replays the same changes on top. Leaving the page leaves the session.
 * `generation` opens it anew, e.g. after a restored version. Mit jeder Änderung der Verbindung fragt es
 * nach, was die Person noch darf: Die Rolle liest die Seite aus der Abfrage der Datei (edit-page.tsx).
 */
export const useSessionFile = (fileId: string, generation: number): SessionFile => {
  const files = useFiles();
  const { queries, commands, collabUrl } = files;
  const queryClient = useQueryClient();
  const [state, setState] = useState<SessionFile>({ status: "loading" });
  /** Wie oft die Datei neu geöffnet wurde, weil es beim Laden schon eine neue Version gab. */
  const [again, setAgain] = useState(0);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new generation opens the session again
  useEffect(() => {
    let cancelled = false;
    let close = () => {};
    setState({ status: "loading" });

    const setNoAccess = (noAccess: boolean) =>
      setState((current) => (current.status === "ready" ? { ...current, noAccess } : current));
    // Bei jedem anderen Fehler (kein Netz, abgemeldet) bleibt es, wie es war.
    const checkAccess = async () => {
      if (cancelled) return;
      const answer = await commands.readNode(fileId).catch((error) => (isGone(error) ? null : undefined));
      if (cancelled || answer === undefined) return;
      if (answer) queryClient.setQueryData(queries.node(fileId).queryKey, answer);
      setNoAccess(answer === null);
    };

    const open = async () => {
      const createSocket = watchedSocket(() => void checkAccess());
      const channel = await joinSession(collabUrl(fileId), {
        maxAttempts: 3,
        createSocket,
        onOutdated: () => cancelled || setAgain((count) => count + 1),
        onReplaced: (replacedBy) =>
          setState((current) => (current.status === "ready" ? { ...current, replacedBy } : current)),
      });
      close = channel.close;
      if (cancelled) return close();
      const [node, bytes] = await Promise.all([
        queryClient.fetchQuery(queries.node(fileId)),
        commands.content(fileId, channel.baseVersion),
      ]);
      if (cancelled) return close();
      setState({
        status: "ready",
        noAccess: false,
        replacedBy: undefined,
        file: {
          name: node.name,
          parentId: node.parentId,
          bytes,
          readOnly: node.role === "view",
          owned: node.role === "owner",
          collaboration: { channel, documentId: fileId },
          images: imageStore(files, fileId),
        },
      });
    };
    open().catch((error: unknown) => {
      if (!cancelled) setState({ status: "error", message: messageOf(error) });
    });

    return () => {
      cancelled = true;
      close();
    };
  }, [fileId, generation, again]);

  return state;
};
