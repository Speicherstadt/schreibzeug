import type { ApiErrorCode } from "@schreibzeug/files-api";
import { type ApiFailure, isApiFailure, messageOf } from "./client";

/**
 * Warum ein Dialog mit einem Eingabefeld nicht durchging: was da steht, und ob es an der Eingabe liegt (`input`).
 * Fällt nur der Server aus, sucht man den Fehler sonst im Namen oder in der Adresse.
 */
export type InputError = { message: string; input: boolean };

/** Die Codes des Servers und der Desktop-App, bei denen der Name oder die Adresse der Grund ist. */
const ABOUT_INPUT: ReadonlySet<string> = new Set([
  "name_taken",
  "name_hidden",
  "no_account",
  "already_yours",
] satisfies ApiErrorCode[]);

/** Die Prüfung vor dem Senden hat die Eingabe abgelehnt. */
export const refusedInput = (message: string): InputError => ({ message, input: true });

/**
 * Ob der Server die Eingabe ablehnt. Ohne Code ist `invalid` die Prüfung durch das Schema, etwa ein Name, der erst mit
 * seiner Endung zu lang ist; bekommen die Schemas Codes (#205), gehören sie in ABOUT_INPUT.
 */
const refusesInput = ({ error }: ApiFailure): boolean =>
  error.code === undefined ? error.kind === "invalid" : ABOUT_INPUT.has(error.code);

/** Das Senden ist gescheitert: an der Eingabe oder an etwas anderem. */
export const sendingFailed = (failure: unknown): InputError => ({
  message: messageOf(failure),
  input: isApiFailure(failure) && refusesInput(failure),
});

/** Für das Feld: ungültig und mit der Meldung verbunden, wenn es an der Eingabe liegt. */
export const fieldProps = (error: InputError | null, messageId: string) => ({
  "aria-invalid": error?.input ?? false,
  "aria-describedby": error?.input ? messageId : undefined,
});
