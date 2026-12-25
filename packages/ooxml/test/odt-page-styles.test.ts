import { describe, expect, it } from "vitest";
import { canReturnToPageStyle } from "../src/odt-page-styles";

const style = (name: string, page?: string, parent = "", family = "paragraph") =>
  `<style:style style:name="${name}" style:family="${family}" style:parent-style-name="${parent}"${page === undefined ? "" : ` style:master-page-name="${page}"`}/>`;
const page = (name: string, next = "") =>
  `<style:master-page style:name="${name}"${next && ` style:next-style-name="${next}"`}/>`;
const STYLES = [
  style("Kapitel", "Standard"),
  page("Standard"),
  page("Quer"),
  page("Erste", "Standard"),
  page("Links", "Rechts"),
  page("Rechts", "Links"),
].join("");
const AUTOMATIC = [
  style("S", "Standard"),
  style("Q", "Quer"),
  style("E", "Erste"),
  style("L", "Links"),
  style("K", undefined, "Kapitel"),
  style("Ohne", "", "Kapitel"),
  style("X", undefined, "X"),
].join("");
const text = (names: string) =>
  names
    .split(" ")
    .map((name) => `<text:p text:style-name="${name}">Ein</text:p>`)
    .join("");

// Verglichen mit den Verweisen auf Kopfzeilen, die x2t in umgewandelte Dateien schreibt.
describe("canReturnToPageStyle", () => {
  it.each([
    ["one page style", "P P", false],
    ["the same one again", "S P K", false],
    ["another one from the first page on", "Q P", false],
    ["a first page and the pages after it", "E P S", false],
    ["a style that takes back the page style of its parent", "Q Ohne", false],
    ["a style that is its own parent", "S X", false],
    ["one that comes back", "S Q S", true],
    ["one that comes back after a start without a page style", "P Q S", true],
    ["one that comes back with the parent of a style", "Q Q K Q", true],
    // Nach „Quer“ führt schon ein Seitenumbruch zu „Standard“ zurück.
    ["one that may come back with a page break", "S Q P", true],
    ["a break after a page style that none follows", "Q P Q", true],
    ["left and right pages in turn", "L P", true],
  ])("sees %s", (_, names, expected) => {
    expect(canReturnToPageStyle(AUTOMATIC + text(names), STYLES)).toBe(expected);
  });

  it("starts with the first page style where none is called Standard", () => {
    const styles = page("MP0") + page("MP1");
    const automatic = style("A", "MP0") + style("B", "MP1");
    expect(canReturnToPageStyle(automatic + text("P A"), styles)).toBe(false);
    expect(canReturnToPageStyle(automatic + text("P B"), styles)).toBe(true);
  });

  // „Standard“ gilt bei x2t nur nach einem Umbruch, am Anfang die erste Seitenvorlage der Datei.
  it("starts with the first page style of the file, even when Standard comes later", () => {
    const styles = page("Links", "Rechts") + page("Rechts", "Links") + page("Standard");
    expect(canReturnToPageStyle(text("P"), styles)).toBe(true);
    expect(canReturnToPageStyle(style("U", "Unbekannt") + text("U"), styles)).toBe(true);
  });

  // x2t begann solche Dateien mit der ersten Seitenvorlage statt mit der geerbten.
  it("does not rely on a page style that the first paragraph has from the parent of its style", () => {
    const styles = page("Links", "Rechts") + page("Rechts", "Links") + page("Standard");
    const automatic = style("Kapitel", "Standard") + style("K", undefined, "Kapitel");
    expect(canReturnToPageStyle(automatic + text("K P"), styles)).toBe(true);
  });

  it("reads the page styles of named styles, and those of the text first", () => {
    const named = style("N", "Quer") + style("Q", "Standard");
    expect(canReturnToPageStyle(AUTOMATIC + text("S N S"), STYLES + named)).toBe(true);
    expect(canReturnToPageStyle(AUTOMATIC + text("S Q S"), STYLES + named)).toBe(true);
  });

  it("sees page styles behind a text box before the first paragraph", () => {
    const box = `<draw:frame><draw:text-box>${text("P")}</draw:text-box></draw:frame>`;
    expect(canReturnToPageStyle(AUTOMATIC + box + text("S Q S"), STYLES)).toBe(true);
  });

  it("does not take deleted text for the start", () => {
    const deleted = `<text:tracked-changes>${text("Q")}</text:tracked-changes>`;
    expect(canReturnToPageStyle(AUTOMATIC + deleted + text("E P"), STYLES)).toBe(false);
  });

  // So schreibt LibreOffice ein Textfeld, das an der Seite verankert ist.
  it("does not take a text box before the first paragraph for the start", () => {
    const box = `<draw:frame><draw:text-box>${text("P")}</draw:text-box></draw:frame>`;
    const styles = page("Standard") + page("Erste", "Folge") + page("Folge", "Folge");
    expect(canReturnToPageStyle(AUTOMATIC + style("F", "Folge") + box + text("E F"), styles)).toBe(false);
  });

  it("does not take a text style for the paragraph style of the same name", () => {
    const automatic = AUTOMATIC + style("Q", undefined, "", "text");
    expect(canReturnToPageStyle(automatic + text("S Q"), STYLES)).toBe(true);
  });

  it.each([
    ["heading", '<text:h text:style-name="Q">Ein</text:h>'],
    ["table", '<table:table table:style-name="T"></table:table>'],
  ])("sees the page style of a %s", (_, block) => {
    const automatic = AUTOMATIC + style("T", "Quer", "", "table");
    expect(canReturnToPageStyle(automatic + text("S") + block, STYLES)).toBe(true);
  });
});
