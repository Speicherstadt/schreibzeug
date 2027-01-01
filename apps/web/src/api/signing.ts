import {
  type CreateSignatureRequest,
  type Sign,
  signatureEventSchema,
  signatureRequestSchema,
  signingSchema,
} from "@schreibzeug/files-api";
import { z } from "zod";
import { type ApiClient, expectBytes, expectJson, expectOk } from "./client";

const signedSchema = z.object({ completed: z.boolean() });

/**
 * Unterschreiben über einen Link (apps/server src/signing/routes.ts): ohne Sitzung, der Link allein
 * berechtigt, und nur für den Teil der Person.
 */
/**
 * Der Link als Teil des Pfads: kodiert, denn der Router hat ihn dekodiert, und der Client setzt ihn
 * so ein, wie er ist. Ein „/..“ darin führte sonst zu anderen Routen (sicherheit-pruefen zu #169).
 */
const param = (token: string) => ({ token: encodeURIComponent(token) });

export const signingApi = (api: ApiClient) => ({
  read: (token: string) => expectJson(api.sign[":token"].$get({ param: param(token) }), signingSchema),
  content: (token: string) => expectBytes(api.sign[":token"].content.$get({ param: param(token) })),
  sign: (token: string, strokes: Sign["strokes"]) =>
    expectJson(api.sign[":token"].sign.$post({ param: param(token), json: { strokes } }), signedSchema),
  decline: (token: string, reason: string) =>
    expectOk(
      api.sign[":token"].decline.$post({
        param: param(token),
        json: reason.trim() ? { reason: reason.trim() } : {},
      }),
    ),
});

export type SigningApi = ReturnType<typeof signingApi>;

/** Unterschriften anfordern, für den Eigentümer der Datei (apps/server src/signing/routes.ts). */
export const signatureRequestApi = (api: ApiClient) => ({
  list: (fileId: string) =>
    expectJson(
      api.files[":id"]["signature-requests"].$get({ param: { id: fileId } }),
      signatureRequestSchema.array(),
    ),
  create: (fileId: string, request: CreateSignatureRequest) =>
    expectJson(
      api.files[":id"]["signature-requests"].$post({ param: { id: fileId }, json: request }),
      signatureRequestSchema,
    ),
  cancel: (id: string) =>
    expectJson(api["signature-requests"][":id"].$delete({ param: { id } }), signatureRequestSchema),
  /** Verschickt den Link der Person an der Stelle `signer` noch einmal. */
  mailAgain: (id: string, signer: number) =>
    expectJson(
      api["signature-requests"][":id"].mail.$post({ param: { id }, json: { signer } }),
      signatureRequestSchema,
    ),
  events: (id: string) =>
    expectJson(api["signature-requests"][":id"].events.$get({ param: { id } }), signatureEventSchema.array()),
  content: (id: string) => expectBytes(api["signature-requests"][":id"].content.$get({ param: { id } })),
});

export type SignatureRequestApi = ReturnType<typeof signatureRequestApi>;
