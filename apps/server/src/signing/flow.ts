import type { CreateSignatureRequest, Decline, Sign } from "@schreibzeug/files-api";
import { addInkSignature } from "@schreibzeug/pdf-sign";
import { sha256Of } from "../blobs";
import type { Queryable } from "../db/database";
import type { UserId } from "../files/access";
import * as repository from "../files/repository";
import { createNumberedFile, MAX_NAME_ATTEMPTS, type StoreDeps } from "../files/store";
import { fail, failWith, ok, type Result } from "../result";
import type { SigningMail, WithMails } from "./delivery";
import { eventsOf, recordEvent, type Visitor } from "./events";
import type { Language } from "./letter";
import { mailedEvents, nextMail, planMails, roomForMails, sendsLinks } from "./mails";
import { enterReport, type Report, separateReport, withReportPages } from "./report";
import {
  createRequest,
  findOwnRequest,
  findSigning,
  recordDecline,
  recordSignature,
  resultPlace,
  type Signing,
  setResultFiles,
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
  /** Der Mailserver für die Links; ohne ihn gibt die anfordernde Person sie weiter. */
  mail?: SigningMail | undefined;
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
  input: CreateSignatureRequest & { language: Language },
  visitor: Visitor,
  now: Date,
): Promise<Result<WithMails>> => {
  const { db, blobs } = deps;
  if (input.mail && !deps.mail) return fail("invalid", "signing_mail_not_set_up");
  const access = repository.requireFile(db, owner, fileId, "owner");
  if (!access.ok) return access;
  if (access.value.node.mime !== PDF) return fail("invalid", "signing_only_pdf");
  const changed = changedSince(deps, access.value.node, fileId, input.version);
  if (changed) return fail("conflict", changed);
  const found = repository.findVersion(db, owner, fileId, input.version);
  if (!found.ok) return found;
  const { sha256 } = found.value.version;
  const frozen = await blobs.get(sha256);
  const probe = await addInkSignature(
    frozen,
    input.signers.flatMap((signer) => signer.fields),
    { strokes: PROBE, author: "", date: now },
  );
  if (!probe.ok) return failWith("invalid", { message: probe.error, code: probe.code });
  const isMailed = ({ email }: { email: string }) => input.mail && email !== "";
  const namesOf = (signers: typeof input.signers) => signers.map(({ name }) => name);
  const prepared = await withReportPages(
    frozen,
    namesOf(input.signers),
    namesOf(input.signers.filter(isMailed)),
  );
  if (!prepared.ok) return failWith("invalid", { message: prepared.error, code: prepared.code });
  const { pdf, pages } = prepared.value;
  const rehearsed = await deps.serverSignature.rehearse(pdf, now);
  if (!rehearsed.ok) return rehearsed;
  const currentSha256 = pages > 0 ? await blobs.put(pdf) : sha256;
  // Nach dem Warten noch einmal: Inzwischen kann eine neuere Version gespeichert sein.
  const still = repository.requireFile(db, owner, fileId, "owner");
  if (!still.ok) return still;
  const changedMeanwhile = changedSince(deps, still.value.node, fileId, input.version);
  if (changedMeanwhile) return fail("conflict", changedMeanwhile);
  return db.transaction((tx) => {
    const mailed = input.signers.filter(isMailed).length;
    // Ohne Versand gilt keine Grenze: Nach einer Übertragung (files/transfer.ts) kann das Konto schon darüber liegen.
    const room = mailed > 0 ? roomForMails(tx, owner, mailed, now) : ok(null);
    if (!room.ok) return room;
    const request = createRequest(
      tx,
      owner,
      {
        fileId,
        version: input.version,
        baseSha256: sha256,
        currentSha256,
        reportPages: pages,
        days: input.days,
        ordered: input.ordered,
        signers: input.signers,
      },
      visitor,
      now,
    );
    // Der Reihe nach bekommt nur die erste Person gleich ihre E-Mail: Die anderen könnten noch nichts damit tun.
    const recipients = request.signers.flatMap((signer, at) =>
      isMailed(signer) ? [{ signerId: signer.id, due: !input.ordered || at === 0 }] : [],
    );
    const mails = planMails(tx, owner, recipients, input.language, now);
    // Noch einmal gelesen: Jetzt steht an jeder Person, ob ihr Link verschickt wird.
    const planned = findOwnRequest(tx, owner, request.id, now);
    return planned.ok ? ok({ request: planned.value, mails }) : planned;
  });
};

/** „Vertrag.pdf“ → „Vertrag (unterschrieben).pdf“. */
export const signedNameOf = (name: string, suffix = "unterschrieben"): string =>
  `${name.replace(/\.pdf$/i, "")} (${suffix}).pdf`;

/** Was am Ende einer Unterschrift steht: das PDF und, wenn er nicht darin steht, der Prüfbericht. */
type SignedPdfs = { signed: Uint8Array; report: Uint8Array | null };
type Stored = { size: number; sha256: string };

/**
 * Das fertige PDF als neue Datei neben dem Original, mit Nummer, wenn der Name vergeben ist; liegt
 * der Ordner nicht mehr bereit, in den eigenen Dateien. Ein eigener Prüfbericht kommt dazu. In der
 * Transaktion der letzten Unterschrift: Ohne die Dateien ist auch die Unterschrift nicht festgehalten.
 */
const storeResult = (db: Queryable, { request }: Signing, signed: Stored, report: Stored | null) => {
  const { owner, name, parentId } = resultPlace(db, request.id);
  const store = (input: { name: string } & Stored): string => {
    const beside = createNumberedFile(db, owner, { ...input, parentId }, MAX_NAME_ATTEMPTS);
    const stored = beside.ok
      ? beside
      : createNumberedFile(db, owner, { ...input, parentId: null }, MAX_NAME_ATTEMPTS);
    if (!stored.ok)
      throw new Error(`Das unterschriebene PDF ließ sich nicht ablegen: ${stored.error.message}`);
    return stored.value.node.id;
  };
  setResultFiles(db, request.id, {
    resultFileId: store({ name: signedNameOf(name), ...signed }),
    reportFileId: report && store({ name: signedNameOf(name, "Prüfbericht"), ...report }),
  });
};

/** Der Bericht mit dem Protokoll bis hierher und der Unterschrift, die gerade ins PDF kommt. */
const reportOf = (
  { db }: SigningDeps,
  { request, signer, node, requesterName }: Signing,
  visitor: Visitor,
  now: Date,
): Report => ({
  document: node.name,
  requester: requesterName,
  byMail: sendsLinks(db, request.id),
  // Nach der Zeit wie das Protokoll: Inzwischen kann jemand einen Link geöffnet haben.
  events: [
    ...eventsOf(db, request.id),
    // Je Person die erste E-Mail: So viele Zeilen hat der Bericht dafür Platz (`reportPagesFor`).
    ...new Map(
      mailedEvents(db, request.id)
        .toReversed()
        .map((mail) => [mail.signerId, mail]),
    ).values(),
    {
      kind: "signed" as const,
      at: now,
      sha256: request.currentSha256,
      byRequester: visitor.userId === request.createdBy,
      signerName: signer.name,
    },
  ].sort((a, b) => a.at.getTime() - b.at.getTime()),
});

/**
 * Das PDF mit den Strichen in allen Feldern der Person, vom Server signiert. Unterschreibt sie als Letzte,
 * kommt vor dieser Signatur der Prüfbericht hinein, oder er liegt als eigenes, signiertes PDF daneben.
 */
const signedPdfs = async (
  deps: SigningDeps,
  signing: Signing,
  { strokes, visitor }: { strokes: Sign["strokes"]; visitor: Visitor },
  now: Date,
): Promise<Result<SignedPdfs>> => {
  const { blobs, serverSignature } = deps;
  const { request, signer, fields } = signing;
  const inked = await addInkSignature(await blobs.get(request.currentSha256), fields, {
    strokes,
    author: signer.name,
    date: now,
  });
  if (!inked.ok) return failWith("invalid", { message: inked.error, code: inked.code });
  const report = signing.othersPending === 0 ? reportOf(deps, signing, visitor, now) : null;
  const entered = report && (await enterReport(inked.value, request.reportPages, report, now));
  if (entered && !entered.ok) return failWith("invalid", { message: entered.error, code: entered.code });
  const reason = `Nach der Unterschrift von ${signer.name}`;
  const signed = await serverSignature.sign(entered ? entered.value : inked.value, { reason, date: now });
  if (!signed.ok) return signed;
  if (!report || entered) return ok({ signed: signed.value, report: null });
  const separate = await separateReport({ ...report, signedSha256: sha256Of(signed.value) });
  const sealed = await serverSignature.sign(separate, { reason: "Prüfbericht", date: now });
  return sealed.ok ? ok({ signed: signed.value, report: sealed.value }) : sealed;
};

const stored = async ({ blobs }: SigningDeps, bytes: Uint8Array): Promise<Stored> => ({
  size: bytes.byteLength,
  sha256: await blobs.put(bytes),
});

/** So oft wird eine Unterschrift neu gesetzt, wenn eine andere Person gerade zugleich unterschrieb. */
const ATTEMPTS = 3;

/**
 * Setzt die gezeichnete Unterschrift in alle Felder der Person, als inkrementelles Update über dem
 * Stand des Vorgangs, und signiert es; danach gilt ihr Link nicht mehr. Unterschreibt eine andere Person zugleich,
 * wird auf deren Stand neu gesetzt. `mails`: die E-Mail an die Person, die danach an der Reihe ist.
 */
export const signWithLink = async (
  deps: SigningDeps & { log?: (message: string) => void },
  token: string,
  { strokes }: Sign,
  visitor: Visitor,
  clock: () => Date,
): Promise<Result<{ completed: boolean; mails: number[] }>> => {
  for (let attempt = 1; ; attempt += 1) {
    // Je Versuch die Zeit von jetzt: Sonst stünde eine neu gesetzte Unterschrift vor der, auf die sie kam.
    const now = clock();
    const found = findSigning(deps.db, token, now);
    if (!found.ok) return found;
    const signing = found.value;
    // Früh und mit eigener Meldung; verbindlich prüft es `recordSignature` in der Transaktion.
    if (signing.waitingFor > 0) return fail("conflict", "signing_not_your_turn");
    const previous = signing.request.currentSha256;
    const made = await signedPdfs(deps, signing, { strokes, visitor }, now);
    if (!made.ok) return made;
    const signed = await stored(deps, made.value.signed);
    const report = made.value.report && (await stored(deps, made.value.report));
    const recorded = deps.db.transaction((tx) => {
      const result = recordSignature(tx, { signing, previous, next: signed.sha256, visitor }, now);
      if (!result.ok) return result;
      if (result.value.completed) storeResult(tx, signing, signed, report);
      return ok({ ...result.value, mails: nextMail(tx, signing.request.id, now, deps.log) });
    });
    if (recorded.ok || attempt >= ATTEMPTS) return recorded;
  }
};

export const declineWithLink = (
  deps: StoreDeps,
  token: string,
  { reason }: Decline,
  visitor: Visitor,
  now: Date,
): Result<null> => {
  const found = findSigning(deps.db, token, now);
  if (!found.ok) return found;
  deps.db.transaction((tx) => recordDecline(tx, found.value, { reason, visitor }, now));
  return ok(null);
};

/** Was der Link öffnet; das erste Mal je Person steht im Protokoll. */
export const openWithLink = ({ db }: StoreDeps, token: string, visitor: Visitor, now: Date) => {
  const found = findSigning(db, token, now);
  if (!found.ok) return found;
  const { request, signer } = found.value;
  recordEvent(
    db,
    { request, signerId: signer.id, kind: "opened", sha256: request.currentSha256, visitor },
    now,
  );
  return found;
};

/** Der Stand des Vorgangs als PDF, für die Person mit dem Link; auch das heißt, dass sie ihn öffnete. */
export const signingContent = async (deps: StoreDeps, token: string, visitor: Visitor, now: Date) => {
  const found = openWithLink(deps, token, visitor, now);
  if (!found.ok) return found;
  return ok({ name: found.value.node.name, bytes: await deps.blobs.get(found.value.request.currentSha256) });
};
