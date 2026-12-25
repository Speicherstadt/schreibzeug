import { type ImageStore, type JoinOptions, joinSession } from "@schreibzeug/editor-core";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { messageOf } from "../api/client";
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
  | { status: "ready"; file: OpenedFile & { parentId: string | null; owned: boolean } };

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
    const watched: ReturnType<CreateSocket> = {
      send: (data) => socket.send(data),
      close: () => socket.close(),
      onopen: null,
      onmessage: null,
      onclose: null,
    };
    // Nicht mit addEventListener: Der WebSocket der Demo (demo/page-socket.ts) kennt es nicht.
    socket.onopen = () => {
      changed();
      watched.onopen?.();
    };
    socket.onmessage = (event) => watched.onmessage?.(event);
    socket.onclose = () => {
      changed();
      watched.onclose?.();
    };
    return watched;
  };

/**
 * Joins the file's editing session and loads the version it started from: everyone in a session
 * opens the same bytes and replays the same changes on top. Leaving the page leaves the session.
 * `generation` opens it anew, e.g. after a restored version. Mit jeder Änderung der Verbindung fragt es
 * die Datei neu ab: Was die Person noch darf, liest die Seite dort (edit-page.tsx).
 */
export const useSessionFile = (fileId: string, generation: number): SessionFile => {
  const files = useFiles();
  const { queries, commands, collabUrl } = files;
  const queryClient = useQueryClient();
  const [state, setState] = useState<SessionFile>({ status: "loading" });

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new generation opens the session again
  useEffect(() => {
    let cancelled = false;
    let close = () => {};
    setState({ status: "loading" });

    const refreshNode = () => {
      if (cancelled) return;
      queryClient.fetchQuery({ ...queries.node(fileId), staleTime: 0 }).catch(() => {});
    };

    const open = async () => {
      const createSocket = watchedSocket(refreshNode);
      const channel = await joinSession(collabUrl(fileId), { maxAttempts: 3, createSocket });
      close = channel.close;
      if (cancelled) return close();
      const [node, bytes] = await Promise.all([
        queryClient.fetchQuery(queries.node(fileId)),
        commands.content(fileId, channel.baseVersion),
      ]);
      if (cancelled) return close();
      setState({
        status: "ready",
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
  }, [fileId, generation]);

  return state;
};
