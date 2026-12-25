import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { repairOdtComments } from "../src";

const start = (name: string) =>
  `<office:annotation office:name="${name}"><text:p>Stimmt das?</text:p></office:annotation>`;
/** Ein Kommentar ohne Ende, wie LibreOffice ihn schreibt. */
const point = "<office:annotation><text:p>Stimmt das?</text:p></office:annotation>";
const end = (name: string) => `<office:annotation-end office:name="${name}"/>`;
/** Eine Seitenvorlage; x2t gibt den Absätzen darin je eigene Namen. */
const page = (name: string, header: string, next = "") =>
  `<style:master-page style:name="${name}"${next && ` style:next-style-name="${next}"`}><style:header><text:p text:style-name="${name}P">${header}</text:p></style:header></style:master-page>`;
const span = (inner: string) => `<text:span>${inner}</text:span>`;
const WHOLE = span("Ein") + start("comment_0") + span("Entwurf") + end("comment_0");
const LOOSE = span("Ein") + span("Entwurf") + end("comment_0");
const PLAIN = span("Ein") + span("Entwurf");

const pack = (styles: string, used = "Standard") =>
  zipSync({
    mimetype: [strToU8("application/vnd.oasis.opendocument.text"), { level: 0 }],
    "content.xml": strToU8(`<style:style style:name="P1" style:master-page-name="${used}"/>`),
    "styles.xml": strToU8(styles),
  });
const stylesOf = (odt: Uint8Array) => strFromU8(unzipSync(odt)["styles.xml"] ?? new Uint8Array());
const repaired = (styles: string, used?: string) => stylesOf(repairOdtComments(pack(styles, used)));

describe("repairOdtComments", () => {
  // Sonst öffnet LibreOffice die Datei, zeigt den Kommentar aber nicht.
  it("moves a comment to the same place in the page style the text uses", () => {
    const styles = page("Standard", WHOLE) + page("MasterPage2", LOOSE);
    expect(repaired(styles, "MasterPage2")).toBe(page("Standard", PLAIN) + page("MasterPage2", WHOLE));
  });

  it("moves it as well when the text reaches the page style only after another", () => {
    const styles = (first: string, third: string) =>
      page("Standard", first) + page("MasterPage2", "", "MasterPage3") + page("MasterPage3", third);
    expect(repaired(styles(WHOLE, LOOSE), "MasterPage2")).toBe(styles(PLAIN, WHOLE));
  });

  it("moves two comments, one inside the other", () => {
    const whole =
      start("comment_0") +
      span("Ein") +
      start("comment_1") +
      span("Wort") +
      end("comment_1") +
      end("comment_0");
    const loose = span("Ein") + span("Wort") + end("comment_1") + end("comment_0");
    expect(repaired(page("Standard", whole) + page("MasterPage2", loose), "MasterPage2")).toBe(
      page("Standard", span("Ein") + span("Wort")) + page("MasterPage2", whole),
    );
  });

  it("starts a comment right before its end when the page styles differ", () => {
    const styles = page("Standard", WHOLE) + page("MasterPage2", end("comment_0"));
    expect(repaired(styles, "MasterPage2")).toBe(
      page("Standard", PLAIN) + page("MasterPage2", start("comment_0") + end("comment_0")),
    );
  });

  // Am selben Ort im Text, auch mitten in einem Wort; so schreibt x2t es nach einer Datei aus LibreOffice.
  it("moves comments without an end to a page style with the same header", () => {
    const styles = (first: string, second: string) =>
      page("Standard", span(first)) + page("Andere", span("Rechnung")) + page("MasterPage2", span(second));
    const named = `Ent${start("comment_0")}wu${start("comment_1")}rf`;
    expect(repaired(styles(named, "Entwurf"), "MasterPage2")).toBe(
      styles("Entwurf", `Ent${point}wu${point}rf`),
    );
  });

  it.each([
    ["the text uses its page style", "Standard", "Entwurf"],
    ["no page style in use has the same header", "MasterPage2", "Rechnung"],
  ])("leaves a comment without an end where it is when %s", (_, used, second) => {
    const styles = (comment: string) =>
      page("Standard", span(`Ent${comment}wurf`)) + page("MasterPage2", second);
    // Mit Namen, aber ohne Ende geht seine Stelle beim nächsten Umwandeln verloren.
    expect(repaired(styles(start("comment_0")), used)).toBe(styles(point));
  });

  it.each(["Standard", "Andere"])("takes only the loose end away when the text uses %s", (used) => {
    expect(repaired(page("Standard", WHOLE) + page("MasterPage2", LOOSE), used)).toBe(
      page("Standard", WHOLE) + page("MasterPage2", PLAIN),
    );
  });

  it("takes an end away whose comment starts nowhere", () => {
    expect(repaired(page("Standard", LOOSE))).toBe(page("Standard", PLAIN));
  });

  // Daran erkennen andere Programme das Format (ODF 1.2 Teil 3, 3.3).
  it("leaves the format as the first part, not packed", () => {
    const odt = repairOdtComments(pack(page("Standard", WHOLE) + page("MasterPage2", LOOSE)));
    expect(Object.keys(unzipSync(odt))[0]).toBe("mimetype");
    expect(strFromU8(odt.subarray(30, 77))).toBe("mimetypeapplication/vnd.oasis.opendocument.text");
  });

  it.each([
    ["every comment whole", page("Standard", WHOLE) + page("MasterPage2", PLAIN)],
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
