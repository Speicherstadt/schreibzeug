import type { CreateSignatureRequest, Decline, Sign } from "@schreibzeug/files-api";
import { addInkSignature } from "@schreibzeug/pdf-sign";
import type { Queryable } from "../db/database";
import type { UserId } from "../files/access";
import * as repository from "../files/repository";
import { createNumberedFile, MAX_NAME_ATTEMPTS, type StoreDeps } from "../files/store";
import { fail, failWith, ok, type Result } from "../result";
import {
  createRequest,
  findSigning,
  type RequestView,
  recordDecline,
  recordSignature,
  resultPlace,
  type Signing,
  setResultFile,
} from "./requests";
import type { ServerSignature } from "./server-signature";

/**
 * Was zum Vorgang Bytes und das PDF braucht: anlegen über der eingefrorenen Version, eine Unterschrift
 * als inkrementelles Update (pdf-sign `addInkSignature`) und darüber die Signatur des Servers
 * (server-signature.ts), das fertige PDF als neue Datei.
 */

const PDF = "application/pdf";

export type SigningDeps = StoreDeps & { serverSignature: ServerSignature };

export type RequestDeps = SigningDeps & {
  /**
   * Die Version, die die offene Sitzung der Datei hält (collab/hub.ts `storedVersion`); undefined
   * ohne Sitzung. Der Dialog zeigt die Seiten aus dem Editor, also gilt nur diese Version.
   */
  storedVersion?: ((fileId: string) => number | undefined) | undefined;
};

/** Was gegen den Vorgang über `version` spricht: eine neuere Version, oder der Editor zeigt eine andere. */
const changedSince = (
  deps: RequestDeps,
  node: { version: number | null },
  fileId: string,
  version: number,
) => {
  if (node.version !== version) return "signing_file_changed";
  const shown = deps.storedVersion?.(fileId);
  return shown !== undefined && shown !== version ? "signing_changed_outside" : null;
};

/** Ein Strich, nur um zu prüfen, ob das PDF Unterschriften in diesen Feldern annimmt. */
const PROBE = [
  [
    { x: 0, y: 0 },
    { x: 1, y: 1 },
  ],
];

/**
 * Legt den Vorgang über der Version an, die der Dialog zeigte. Vorher eine Probe: Nimmt das PDF in
 * allen Feldern eine Unterschrift an (Seiten, Lage, verschlüsselt, zertifiziert), und kann der Server
 * darüber signieren? Sonst gäbe es einen Vorgang, den niemand abschließen kann.
 */
export const startRequest = async (
  deps: RequestDeps,
  owner: UserId,
  fileId: string,
  input: CreateSignatureRequest,
  now: Date,
): Promise<Result<RequestView>> => {
  const { db, blobs } = deps;
  const access = repository.requireFile(db, owner, fileId, "owner");
  if (!access.ok) return access;
  if (access.value.node.mime !== PDF) return fail("invalid", "signing_only_pdf");
  const changed = changedSince(deps, access.value.node, fileId, input.version);
  if (changed) return fail("conflict", changed);
  const found = repository.findVersion(db, owner, fileId, input.version);
  if (!found.ok) return found;
  const { sha256 } = found.value.version;
  const probe = await addInkSignature(
    await blobs.get(sha256),
    input.signers.flatMap((signer) => signer.fields),
    { strokes: PROBE, author: "", date: now },
  );
  if (!probe.ok) return failWith("invalid", { message: probe.error, code: probe.code });
  const rehearsed = await deps.serverSignature.rehearse(probe.value, now);
  if (!rehearsed.ok) return rehearsed;
  // Nach dem Warten noch einmal: Inzwischen kann eine neuere Version gespeichert sein.
  const still = repository.requireFile(db, owner, fileId, "owner");
  if (!still.ok) return still;
  const changedMeanwhile = changedSince(deps, still.value.node, fileId, input.version);
  if (changedMeanwhile) return fail("conflict", changedMeanwhile);
  return ok(
    db.transaction((tx) =>
      createRequest(
        tx,
        owner,
        {
          fileId,
          version: input.version,
          sha256,
          days: input.days,
          ordered: input.ordered,
          signers: input.signers,
        },
        now,
      ),
    ),
  );
};

/** „Vertrag.pdf“ → „Vertrag (unterschrieben).pdf“. */
export const signedNameOf = (name: string): string => `${name.replace(/\.pdf$/i, "")} (unterschrieben).pdf`;

/**
 * Das fertige PDF als neue Datei neben dem Original, mit Nummer, wenn der Name vergeben ist; liegt
 * der Ordner nicht mehr bereit, in den eigenen Dateien. In der Transaktion der letzten Unterschrift:
 * Ohne die Datei ist auch die Unterschrift nicht festgehalten.
 */
const storeResult = (db: Queryable, { request }: Signing, content: { size: number; sha256: string }) => {
  const { owner, name, parentId } = resultPlace(db, request.id);
  const input = { name: signedNameOf(name), ...content };
  const beside = createNumberedFile(db, owner, { ...input, parentId }, MAX_NAME_ATTEMPTS);
  const stored = beside.ok
    ? beside
    : createNumberedFile(db, owner, { ...input, parentId: null }, MAX_NAME_ATTEMPTS);
  if (!stored.ok) throw new Error(`Das unterschriebene PDF ließ sich nicht ablegen: ${stored.error.message}`);
  setResultFile(db, request.id, stored.value.node.id);
};

/** Das PDF mit den Strichen in allen Feldern der Person, vom Server signiert. */
const signedPdf = async (
  { blobs, serverSignature }: SigningDeps,
  { request, signer, fields }: Signing,
  strokes: Sign["strokes"],
  now: Date,
): Promise<Result<Uint8Array>> => {
  const inked = await addInkSignature(await blobs.get(request.currentSha256), fields, {
    strokes,
    author: signer.name,
    date: now,
  });
  if (!inked.ok) return failWith("invalid", { message: inked.error, code: inked.code });
  return serverSignature.sign(inked.value, { reason: `Nach der Unterschrift von ${signer.name}`, date: now });
};

/** So oft wird eine Unterschrift neu gesetzt, wenn eine andere Person gerade zugleich unterschrieb. */
const ATTEMPTS = 3;

/**
 * Setzt die gezeichnete Unterschrift in alle Felder der Person, als inkrementelles Update über dem
 * Stand des Vorgangs, und signiert es; danach gilt ihr Link nicht mehr. Unterschreibt eine andere Person zugleich,
 * wird auf deren Stand neu gesetzt.
 */
export const signWithLink = async (
  deps: SigningDeps,
  token: string,
  { strokes }: Sign,
  now: Date,
): Promise<Result<{ completed: boolean }>> => {
  for (let attempt = 1; ; attempt += 1) {
    const found = findSigning(deps.db, token, now);
    if (!found.ok) return found;
    const signing = found.value;
    // Früh und mit eigener Meldung; verbindlich prüft es `recordSignature` in der Transaktion.
    if (signing.waitingFor > 0) return fail("conflict", "signing_not_your_turn");
    const previous = signing.request.currentSha256;
    const signed = await signedPdf(deps, signing, strokes, now);
    if (!signed.ok) return signed;
    const next = await deps.blobs.put(signed.value);
    const recorded = deps.db.transaction((tx) => {
      const result = recordSignature(tx, { signing, previous, next }, now);
      if (result.ok && result.value.completed)
        storeResult(tx, signing, { size: signed.value.byteLength, sha256: next });
      return result;
    });
    if (recorded.ok || attempt >= ATTEMPTS) return recorded;
  }
};

export const declineWithLink = (
  deps: StoreDeps,
  token: string,
  { reason }: Decline,
  now: Date,
): Result<null> => {
  const found = findSigning(deps.db, token, now);
  if (!found.ok) return found;
  deps.db.transaction((tx) => recordDecline(tx, found.value, reason, now));
  return ok(null);
};

/** Der Stand des Vorgangs als PDF, für die Person mit dem Link. */
export const signingContent = async (deps: StoreDeps, token: string, now: Date) => {
  const found = findSigning(deps.db, token, now);
  if (!found.ok) return found;
  return ok({ name: found.value.node.name, bytes: await deps.blobs.get(found.value.request.currentSha256) });
};
