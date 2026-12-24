import { API_MESSAGES, type ApiErrorCode } from "@schreibzeug/files-api";
import { expect, it } from "vitest";
import type { ApiFailure } from "./client";
import { fieldProps, refusedInput, sendingFailed } from "./input-error";

const failure = (status: number, code?: ApiErrorCode): ApiFailure =>
  Object.assign(new Error(), {
    status,
    error: { kind: "internal" as const, ...(code ? { code } : {}), message: code ? API_MESSAGES[code] : "?" },
  });

it("blames what was typed only for the answers about a name or an address", () => {
  const codes = Object.keys(API_MESSAGES) as ApiErrorCode[];
  expect(codes.filter((code) => sendingFailed(failure(400, code)).input).sort()).toEqual([
    "already_yours",
    "name_hidden",
    "name_taken",
    "no_account",
  ]);
});

it("does not blame it when the server fails or cannot be reached, and still says so", () => {
  expect(sendingFailed(failure(500))).toMatchObject({ input: false });
  expect(sendingFailed(new TypeError("Failed to fetch"))).toEqual({
    input: false,
    message: "Der Server ist nicht erreichbar.",
  });
});

it("marks and describes the field only for an error about what was typed", () => {
  expect(fieldProps(refusedInput("Der Name ist zu lang."), "name-error")).toEqual({
    "aria-invalid": true,
    "aria-describedby": "name-error",
  });
  for (const other of [null, sendingFailed(failure(500))])
    expect(fieldProps(other, "name-error")).toEqual({ "aria-invalid": false, "aria-describedby": undefined });
});

it("blames it when the server's check of the form refuses it, which has no code", () => {
  const refused = Object.assign(new Error(), {
    status: 400,
    error: { kind: "invalid" as const, message: "Der Name ist zu lang." },
  });
  expect(sendingFailed(refused)).toEqual({ input: true, message: "Der Name ist zu lang." });
});
