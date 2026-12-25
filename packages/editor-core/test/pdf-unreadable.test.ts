import { describe, expect, it } from "vitest";
import { skipUnreadableDetails } from "../src/pdf-unreadable";

type Info = Record<string, unknown>;

const POLYGON: Info = { type: 6, page: 0, rect: {}, AP: { i: 1 }, Contents: "Form", LE: [1, 2], CA: 0.5 };

/** Liest wie die Engine, die an diesen Angaben scheitert; `reads` hält fest, was sie bekam. */
const reading = (...unreadable: string[]) => {
  const reads: Info[] = [];
  const AscPDF = {
    ReadAnnotFromJSON: (info: Info, doc: unknown) => {
      reads.push(info);
      const broken = unreadable.find((key) => info[key] !== undefined);
      if (broken) throw new Error(broken);
      return { info, doc };
    },
  };
  skipUnreadableDetails({ AscPDF } as never);
  return { reads, read: AscPDF.ReadAnnotFromJSON };
};

describe("skipUnreadableDetails", () => {
  it("reads an annotation once and as it is if the engine can", () => {
    const { reads, read } = reading();
    expect(read(POLYGON, "doc")).toEqual({ info: POLYGON, doc: "doc" });
    expect(reads).toEqual([POLYGON]);
  });

  it("leaves out only the detail the engine fails on", () => {
    const { read } = reading("LE");
    expect(read(POLYGON, "doc")).toEqual({ info: { ...POLYGON, LE: undefined }, doc: "doc" });
  });

  it("does not read an annotation without its place, and reports the first error", () => {
    const { reads, read } = reading("rect");
    expect(() => read(POLYGON, "doc")).toThrow("rect");
    expect(reads.every((info) => info["rect"] !== undefined)).toBe(true);
  });
});
