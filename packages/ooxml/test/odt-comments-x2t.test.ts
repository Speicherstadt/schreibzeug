import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import { repairOdtComments } from "../src";

const start = (name: string) =>
  `<office:annotation office:name="${name}"><text:p>Stimmt das?</text:p></office:annotation>`;
const point = "<office:annotation><text:p>Stimmt das?</text:p></office:annotation>";
const end = (name: string) => `<office:annotation-end office:name="${name}"/>`;
const span = (inner: string) => `<text:span>${inner}</text:span>`;
const header = (inner: string) => `<style:header><text:p>${inner}</text:p></style:header>`;
const footer = (text: string) =>
  text ? `<style:footer><text:p>${span(text)}</text:p></style:footer>` : "<style:footer></style:footer>";
const page = (name: string, inner: string) =>
  `<style:master-page style:name="${name}">${inner}</style:master-page>`;

const repaired = (styles: string, ...used: string[]) => {
  const odt = zipSync({
    "content.xml": strToU8(used.map((name) => `<style:style style:master-page-name="${name}"/>`).join("")),
    "styles.xml": strToU8(styles),
  });
  return strFromU8(unzipSync(repairOdtComments(odt))["styles.xml"] ?? new Uint8Array());
};
/** Leere Bereiche schreibt x2t als ein Tag; ob es danach zwei sind, ist gleich. */
const spans = (xml: string) => xml.replaceAll("<text:span/>", "<text:span></text:span>");

describe("repairOdtComments with the output of x2t", () => {
  // Der Verweis auf den Kommentar steht in der .docx in einem eigenen Lauf. Ohne Kommentar bleibt davon ein
  // leeres <text:span/>, nicht <text:span></text:span>.
  it("moves a comment without an end that has a span of its own", () => {
    const styles = (first: string, second: string) =>
      page("Standard", header(span("Ein ") + first + span("Entwurf"))) +
      page("MasterPage2", header(span("Ein ") + second + span("Entwurf")));
    expect(spans(repaired(styles(span(start("comment_0")), "<text:span/>"), "MasterPage2"))).toBe(
      spans(styles("<text:span/>", span(point))),
    );
  });

  it("keeps the marked text of a comment behind one with a span of its own", () => {
    const whole = start("comment_1") + span("Wort") + end("comment_1");
    const styles = (first: string, second: string) =>
      page("Standard", header(first)) + page("MasterPage2", header(second));
    expect(
      spans(
        repaired(
          styles(span(start("comment_0")) + whole, `<text:span/>${span("Wort")}${end("comment_1")}`),
          "MasterPage2",
        ),
      ),
    ).toBe(spans(styles(`<text:span/>${span("Wort")}`, span(point) + whole)));
  });

  // Der zweite Abschnitt hat eine eigene Kopfzeile und erbt die Fußzeile; „Standard“ bekommt nur die eigene.
  it("keeps the marked text when only the footer before it differs", () => {
    const whole = span("Zwei ") + start("comment_0") + span("Wort") + end("comment_0");
    const loose = span("Zwei ") + span("Wort") + end("comment_0");
    const plain = span("Zwei ") + span("Wort");
    const styles = (first: string, second: string) =>
      page("Standard", footer("") + header(first)) + page("MasterPage3", footer("Fuss") + header(second));
    expect(repaired(styles(whole, loose), "MasterPage3")).toBe(styles(plain, whole));
  });

  it("moves a comment without an end when only the footer differs", () => {
    const styles = (first: string, second: string) =>
      page("Standard", footer("") + header(span(`Zwei ${first}Wort`))) +
      page("MasterPage3", footer("Fuss") + header(span(`Zwei ${second}Wort`)));
    expect(repaired(styles(start("comment_0"), ""), "MasterPage3")).toBe(styles("", point));
  });

  // Zwei Abschnitte mit gleicher Kopfzeile, jeder mit seinem Kommentar: Nicht beide in den ersten.
  it("does not put the comment of one section into the header of another", () => {
    const styles = (standard: string, first: string, second: string) =>
      page("Standard", header(span("Ein ") + standard + span("Entwurf"))) +
      page("MasterPage2", header(span("Ein ") + first + span("Entwurf"))) +
      page("MasterPage3", header(span("Ein ") + second + span("Entwurf")));
    expect(
      spans(
        repaired(
          styles(span(start("comment_1")), span(start("comment_0")), "<text:span/>"),
          "MasterPage2",
          "MasterPage3",
        ),
      ),
    ).toBe(spans(styles("<text:span/>", span(point), span(point))));
  });

  // Eine Antwort steht hinter ihrem Kommentar.
  it("keeps the order of a comment and its reply at the same place", () => {
    const comment = (name: string, text: string) =>
      `<office:annotation office:name="${name}"><text:p>${text}</text:p></office:annotation>`;
    const styles = (first: string, second: string) =>
      page("Standard", header(first)) + page("MasterPage2", header(second));
    const starts = comment("comment_0", "Stimmt das?") + comment("comment_1", "Ja");
    const marked = span("Entwurf") + end("comment_0") + end("comment_1");
    expect(repaired(styles(starts + marked, marked), "MasterPage2")).toBe(
      styles(span("Entwurf"), starts + marked),
    );
  });
});
