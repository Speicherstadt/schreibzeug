import { strToU8, zipSync } from "fflate";
import { expect, it } from "vitest";
import { prepareOdt as separateOdtSections } from "../src";
import { growth } from "./growth";

/*
 * Das läuft beim Öffnen im Hauptthread der Seite, mit Dateien, die von Fremden kommen können. Wird es zu
 * langsam, friert der Tab ein; die Laufzeit muss deshalb mit der Größe der Eingabe linear wachsen.
 */
const many = (n: number, xml: (index: number) => string) =>
  Array.from({ length: n }, (_, at) => xml(at)).join("");
const page = (at: number) => `<style:master-page style:name="p${at}" style:page-layout-name="a"/>`;

it.each<[string, (n: number) => string]>([
  ["page layouts that never end their tag", (n) => many(n, () => "<style:page-layout ")],
  ["page layouts without an end", (n) => many(n, () => '<style:page-layout style:name="a">')],
  ["names in a tag that never ends", (n) => `<style:page-layout ${many(n, () => 'style:name="a" ')}`],
  ["page styles that never end their tag", (n) => many(n, () => "<style:master-page ")],
  [
    "copies whose names are taken",
    (n) =>
      `<office:automatic-styles><style:page-layout style:name="a">x</style:page-layout>${many(n, (at) => `<style:page-layout style:name="a-${at + 2}">x</style:page-layout>`)}</office:automatic-styles>${many(n, page)}`,
  ],
])("takes linear time for %s", { timeout: 120_000 }, (_, make) => {
  const odt = (n: number) => zipSync({ "styles.xml": strToU8(make(n)) });
  expect(growth(separateOdtSections, odt, 1_000)).toBeLessThan(30);
});
