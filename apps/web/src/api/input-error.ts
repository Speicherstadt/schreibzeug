import type { ApiErrorCode } from "@schreibzeug/files-api";
import { isApiFailure, messageOf } from "./client";

/**
 * Warum ein Dialog mit einem Eingabefeld nicht durchging: was da steht, und ob es an der Eingabe liegt (`input`).
 * Fällt nur der Server aus, sucht man den Fehler sonst im Namen oder in der Adresse.
 */
export type InputError = { message: string; input: boolean };

/** Die Antworten des Servers und der Desktop-App, bei denen der Name oder die Adresse der Grund ist. */
const ABOUT_INPUT: ReadonlySet<string | undefined> = new Set([
  "name_taken",
  "name_hidden",
  "no_account",
  "already_yours",
] satisfies ApiErrorCode[]);

/** Die Prüfung vor dem Senden hat die Eingabe abgelehnt. */
export const refusedInput = (message: string): InputError => ({ message, input: true });

/** Das Senden ist gescheitert: an der Eingabe oder an etwas anderem. */
export const sendingFailed = (failure: unknown): InputError => ({
  message: messageOf(failure),
  input: isApiFailure(failure) && ABOUT_INPUT.has(failure.error.code),
});

/** Für das Feld: ungültig und mit der Meldung verbunden, wenn es an der Eingabe liegt. */
export const fieldProps = (error: InputError | null, messageId: string) => ({
  "aria-invalid": error?.input ?? false,
  "aria-describedby": error?.input ? messageId : undefined,
});
