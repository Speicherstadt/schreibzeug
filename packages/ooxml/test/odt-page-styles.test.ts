import { describe, expect, it } from "vitest";
import { repeatedPageStyles } from "../src/odt-page-styles";

const style = (name: string, page?: string, parent = "") =>
  `<style:style style:name="${name}" style:parent-style-name="${parent}"${page === undefined ? "" : ` style:master-page-name="${page}"`}/>`;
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

// So oft schreibt x2t die Kopfzeile, an umgewandelten Dateien nachgesehen.
describe("repeatedPageStyles", () => {
  it.each([
    ["one page style", "P P", []],
    ["the same one again", "S P S", []],
    ["another one from the first page on", "Q S", []],
    ["a first page and the pages after it", "E P S", []],
    ["a style that takes back the page style of its parent", "S Q Ohne", []],
    ["a style that is its own parent", "S X", []],
    ["one that comes back", "S Q S", ["Standard"]],
    ["one that comes back after a start without a page style", "P Q S", ["Standard"]],
    ["one that comes back after a first page", "S E P", ["Standard"]],
    ["one that comes back with the parent of a style", "S Q K", ["Standard"]],
    ["left and right pages in turn", "L P", ["Links"]],
  ])("finds %s", (_, names, repeated) => {
    expect([...repeatedPageStyles(AUTOMATIC + text(names), STYLES)]).toEqual(repeated);
  });

  it("does not count deleted text as the start", () => {
    const deleted = `<text:tracked-changes>${text("P")}</text:tracked-changes>`;
    expect([...repeatedPageStyles(AUTOMATIC + deleted + text("E P"), STYLES)]).toEqual([]);
  });

  it("finds a page style that comes back with a table", () => {
    const table = '<table:table table:style-name="S"></table:table>';
    expect([...repeatedPageStyles(AUTOMATIC + text("S Q") + table, STYLES)]).toEqual(["Standard"]);
  });
});
