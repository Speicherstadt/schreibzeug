import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { repairOdtComments } from "../src";

const start = (name: string) =>
  `<office:annotation office:name="${name}"><text:p>Stimmt das?</text:p></office:annotation>`;
const end = (name: string) => `<office:annotation-end office:name="${name}"/>`;
const page = (name: string, header: string) =>
  `<style:master-page style:name="${name}"><style:header><text:p>${header}</text:p></style:header></style:master-page>`;
const FIRST = page("Standard", `${start("comment_0")}Entwurf${end("comment_0")}`);

const pack = (styles: string) =>
  zipSync({
    mimetype: [strToU8("application/vnd.oasis.opendocument.text"), { level: 0 }],
    "content.xml": strToU8("<office:text/>"),
    "styles.xml": strToU8(styles),
  });
const stylesOf = (odt: Uint8Array) => strFromU8(unzipSync(odt)["styles.xml"] ?? new Uint8Array());

describe("repairOdtComments", () => {
  it("takes away the end of a comment that starts in another page style", () => {
    const odt = repairOdtComments(pack(FIRST + page("MasterPage2", `Entwurf${end("comment_0")}`)));
    expect(stylesOf(odt)).toBe(FIRST + page("MasterPage2", "Entwurf"));
  });

  it("keeps the end of a comment that starts in the same page style", () => {
    const second = (rest: string) =>
      page("MasterPage2", `${start("comment_1")}Neu${end("comment_1")}${rest}`);
    const odt = repairOdtComments(pack(FIRST + second(end("comment_0"))));
    expect(stylesOf(odt)).toBe(FIRST + second(""));
  });

  // Daran erkennen andere Programme das Format (ODF 1.2 Teil 3, 3.3).
  it("leaves the format as the first part, not packed", () => {
    const odt = repairOdtComments(pack(FIRST + page("MasterPage2", end("comment_0"))));
    expect(Object.keys(unzipSync(odt))[0]).toBe("mimetype");
    expect(strFromU8(odt.subarray(30, 77))).toBe("mimetypeapplication/vnd.oasis.opendocument.text");
  });

  it.each([
    ["every comment whole", FIRST + page("MasterPage2", "Entwurf")],
    ["no comments", page("Standard", "Entwurf")],
  ])("returns the same bytes with %s", (_, styles) => {
    const odt = pack(styles);
    expect(repairOdtComments(odt)).toBe(odt);
  });

  it("returns what is not an .odt as it is", () => {
    const broken = new Uint8Array([1, 2, 3]);
    expect(repairOdtComments(broken)).toBe(broken);
  });
});
