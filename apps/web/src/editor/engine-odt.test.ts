import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { afterEach, expect, it, vi } from "vitest";
import { newConverter } from "./engine";

type Request = { id: number; from: string; to: string; bytes: Uint8Array; media: Record<string, Uint8Array> };
type Answer = { bytes?: Uint8Array; error?: string };

/** Ein Konverter-Worker, der antwortet, was der Test sagt; ergibt alle Aufträge der Reihe nach. */
const answering = (answer: (request: Request) => Answer) => {
  const requests: Request[] = [];
  class FakeWorker {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    postMessage(request: Request) {
      requests.push(request);
      queueMicrotask(() => this.onmessage?.({ data: { id: request.id, ...answer(request) } }));
    }
    terminate() {}
  }
  vi.stubGlobal("Worker", FakeWorker);
  return requests;
};

afterEach(() => vi.unstubAllGlobals());

const refs = '<w:headerReference w:type="default" r:id="r1"/><w:footerReference w:type="default" r:id="r2"/>';
const docx = zipSync({
  "word/document.xml": strToU8(`<w:sectPr>${refs}</w:sectPr><w:p/><w:sectPr>${refs}</w:sectPr>`),
});
const page = (name: string, first = "") =>
  `<style:master-page style:name="${name}"><style:header>K</style:header>${first}</style:master-page>`;
const FIRST = "<style:header-first><text:p/></style:header-first>";
const odt = (first: string) =>
  zipSync({
    "styles.xml": strToU8(["Standard", "MasterPage2", "MasterPage3"].map((it) => page(it, first)).join("")),
  });
/** Einmal gepackt: Der Zeitstempel im Archiv ändert sich sonst alle zwei Sekunden. */
const AS_BEFORE = odt("");
const steps = (requests: Request[]) => requests.map(({ from, to }) => `${from}>${to}`);
const media = { "image1.png": new Uint8Array([7]) };
const save = () => newConverter().convert(new Uint8Array([1]), "bin", "odt", media);

it("saves an .odt through a .docx with its images and without empty first pages", async () => {
  const requests = answering(({ to }) => ({ bytes: to === "docx" ? docx : odt(FIRST) }));
  const { bytes } = await save();
  expect(steps(requests)).toEqual(["bin>docx", "docx>odt"]);
  expect(requests[0]?.media).toEqual(media);
  expect(
    strFromU8(unzipSync(requests[1]?.bytes ?? new Uint8Array())["word/document.xml"] ?? new Uint8Array()),
  ).toContain('<w:titlePg w:val="0"/>');
  expect(strFromU8(unzipSync(bytes)["styles.xml"] ?? new Uint8Array())).not.toContain("header-first");
});

it.each<[string, (request: Request) => Answer]>([
  ["the first step fails", ({ to }) => (to === "docx" ? { error: "x2t (code 80)" } : { bytes: AS_BEFORE })],
  [
    "the second step fails",
    ({ from, to }) =>
      to === "docx" ? { bytes: docx } : from === "docx" ? { error: "x2t (code 80)" } : { bytes: AS_BEFORE },
  ],
  ["the .docx is not readable", ({ to }) => ({ bytes: to === "docx" ? new Uint8Array([1, 2]) : AS_BEFORE })],
  [
    "the .odt is not readable",
    ({ from, to }) => ({
      bytes: to === "docx" ? docx : from === "docx" ? new Uint8Array([1, 2]) : AS_BEFORE,
    }),
  ],
])("saves an .odt as before when %s", async (_, answer) => {
  const requests = answering(answer);
  vi.spyOn(console, "warn").mockImplementation(() => {});
  const { bytes } = await save();
  expect(bytes).toEqual(AS_BEFORE);
  expect(requests.at(-1)).toMatchObject({ from: "bin", to: "odt", bytes: new Uint8Array([1]), media });
});

it("says why when the old way fails too", async () => {
  answering(() => ({ error: "x2t (code 80)" }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  await expect(save()).rejects.toThrow("code 80");
});

it("keeps two saves at once apart", async () => {
  const named = (n: number) => zipSync({ "styles.xml": strToU8(page("Standard") + page("MasterPage2") + n) });
  const doc = (n: number) => zipSync({ "word/document.xml": strToU8(`<w:sectPr/>${n}`) });
  const n = (file: Uint8Array, part: string) =>
    Number(strFromU8(unzipSync(file)[part] ?? new Uint8Array()).at(-1));
  answering(({ to, bytes }) => ({
    bytes: to === "docx" ? doc(bytes[0] ?? 0) : named(n(bytes, "word/document.xml")),
  }));
  const converter = newConverter();
  const saved = await Promise.all([1, 2].map((it) => converter.convert(new Uint8Array([it]), "bin", "odt")));
  expect(saved.map(({ bytes }) => n(bytes, "styles.xml"))).toEqual([1, 2]);
});
