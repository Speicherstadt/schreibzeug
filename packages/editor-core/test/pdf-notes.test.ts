import { describe, expect, it } from "vitest";
import { reportOpenNotes } from "../src/pdf-notes";
import { fakeCommentData } from "./fake-engine";

/** Was die Engine zu einer Notiz meldet, deren Stand sie als `solved` liest; ohne Text meldet sie nichts. */
const reported = (solved: boolean | undefined, hasText = true) => {
  const data = fakeCommentData();
  data.asc_putSolved(solved as boolean);
  const prototype = { GetAscCommentData: () => (hasText ? data : undefined) };
  reportOpenNotes({ AscPDF: { CAnnotationText: { prototype } } } as never);
  return prototype.GetAscCommentData();
};

describe("reportOpenNotes", () => {
  it("reports a note that is not resolved as open, not as undefined", () => {
    expect(reported(undefined)?.asc_getSolved()).toBe(false);
    expect(reported(false)?.asc_getSolved()).toBe(false);
  });

  it("leaves a resolved note and a note without text as they are", () => {
    expect(reported(true)?.asc_getSolved()).toBe(true);
    expect(reported(undefined, false)).toBeUndefined();
  });
});
