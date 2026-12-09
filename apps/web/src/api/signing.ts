import { type Sign, signingSchema } from "@schreibzeug/files-api";
import { z } from "zod";
import { type ApiClient, expectBytes, expectJson, expectOk } from "./client";

const signedSchema = z.object({ completed: z.boolean() });

/**
 * Unterschreiben über einen Link (apps/server src/signing/routes.ts): ohne Sitzung, der Link allein
 * berechtigt, und nur für den Teil der Person.
 */
export const signingApi = (api: ApiClient) => ({
  read: (token: string) => expectJson(api.sign[":token"].$get({ param: { token } }), signingSchema),
  content: (token: string) => expectBytes(api.sign[":token"].content.$get({ param: { token } })),
  sign: (token: string, strokes: Sign["strokes"]) =>
    expectJson(api.sign[":token"].sign.$post({ param: { token }, json: { strokes } }), signedSchema),
  decline: (token: string, reason: string) =>
    expectOk(
      api.sign[":token"].decline.$post({
        param: { token },
        json: reason.trim() ? { reason: reason.trim() } : {},
      }),
    ),
});

export type SigningApi = ReturnType<typeof signingApi>;
