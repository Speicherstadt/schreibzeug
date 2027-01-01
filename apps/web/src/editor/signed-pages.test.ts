import { afterEach, describe, expect, it } from "vitest";
import { messageOf } from "../api/client";
import { overwriteGetLocale } from "../paraglide/runtime";
import { pagesOf } from "./signed-pages";

/** Ein PDF mit einer Seite, so gedreht. */
const pdf = (rotate: number) =>
  new TextEncoder().encode(
    [
      "%PDF-1.7",
      "1 0 obj <</Type /Catalog /Pages 2 0 R>> endobj",
      "2 0 obj <</Type /Pages /Kids [3 0 R] /Count 1>> endobj",
      `3 0 obj <</Type /Page /Parent 2 0 R /MediaBox [0 0 200 300] /Rotate ${rotate}>> endobj`,
      "trailer <</Root 1 0 R /Size 4>>",
      "%%EOF",
    ].join("\n"),
  );

const failureOf = (bytes: Uint8Array) => pagesOf(bytes).then(() => "", messageOf);

describe("pagesOf", () => {
  afterEach(() => overwriteGetLocale(() => "de"));

  it("gives the pages as a reader shows them", async () => {
    expect(await pagesOf(pdf(90))).toEqual([{ width: 300, height: 200, rotation: 90 }]);
  });

  it("says a refusal in the interface's language, and nothing technical about an unreadable PDF", async () => {
    overwriteGetLocale(() => "en");
    expect(await failureOf(pdf(45))).toBe("The page is rotated by an angle a PDF does not know.");
    expect(await failureOf(new TextEncoder().encode("kein PDF"))).toBe(
      "The PDF could not be read; a request needs its pages.",
    );
  });
});
