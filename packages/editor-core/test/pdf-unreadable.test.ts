import { describe, expect, it } from "vitest";
import { readStampsWithoutDrawing, skipUnreadableDetails } from "../src/pdf-unreadable";

type Info = Record<string, unknown>;

const POLYGON: Info = { type: 6, page: 0, rect: {}, AP: { i: 1 }, Contents: "Form", LE: [1, 2], CA: 0.5 };

/** Der Verlauf der Engine, an; `turnOff` schaltet ihn aus, wie sie es zum Zeichnen tut (common/History.js). */
const historyOf = () => {
  const AscCommon = { History: { TurnOffHistory: 0 }, g_oTableId: { m_bTurnOff: false } };
  const turnOff = () => {
    AscCommon.History.TurnOffHistory++;
    AscCommon.g_oTableId.m_bTurnOff = true;
  };
  return { AscCommon, turnOff };
};
const ON = { History: { TurnOffHistory: 0 }, g_oTableId: { m_bTurnOff: false } };

/** Liest wie die Engine, die an diesen Angaben scheitert; `reads` hält fest, was sie bekam. */
const reading = (...unreadable: string[]) => {
  const reads: Info[] = [];
  const { AscCommon, turnOff } = historyOf();
  const AscPDF = {
    ReadAnnotFromJSON: (info: Info, doc: unknown) => {
      reads.push(info);
      const broken = unreadable.find((key) => info[key] !== undefined);
      if (broken) {
        turnOff();
        throw new Error(broken);
      }
      return { info, doc };
    },
  };
  skipUnreadableDetails({ AscPDF, AscCommon } as never);
  return { AscCommon, reads, read: AscPDF.ReadAnnotFromJSON };
};

describe("skipUnreadableDetails", () => {
  it("reads an annotation once and as it is if the engine can", () => {
    const { reads, read } = reading();
    expect(read(POLYGON, "doc")).toEqual({ info: POLYGON, doc: "doc" });
    expect(reads).toEqual([POLYGON]);
  });

  it("leaves out only the detail the engine fails on", () => {
    const { AscCommon, read } = reading("LE");
    expect(read(POLYGON, "doc")).toEqual({ info: { ...POLYGON, LE: undefined }, doc: "doc" });
    expect(AscCommon).toEqual(ON);
  });

  it.each(["type", "page", "rect", "AP"])("never leaves out %s, and reports the first error", (needed) => {
    const { reads, read } = reading(needed);
    expect(() => read(POLYGON, "doc")).toThrow(needed);
    expect(reads.every((info) => info[needed] !== undefined)).toBe(true);
  });
});

describe("readStampsWithoutDrawing", () => {
  const drawing = (draw: (turnOff: () => void) => object | null) => {
    const { AscCommon, turnOff } = historyOf();
    const prototype = { CreateStampRender: (_name: string) => draw(turnOff) };
    const CAnnotationStamp = { prototype: { SetRenderStructure: () => {} } };
    readStampsWithoutDrawing({ AscCommon, AscPDF: { CAnnotationStamp, CPDFDoc: { prototype } } } as never);
    return { drawn: prototype.CreateStampRender("SB_Draft"), AscCommon };
  };

  it("leaves a stamp the engine can draw as it is", () => {
    const stamp = { m_aStack: ["Entwurf"] };
    expect(drawing(() => stamp).drawn).toBe(stamp);
  });

  it("reads one the engine does not know, or whose list did not load, without a drawing", () => {
    expect(drawing(() => null).drawn).toEqual({ m_aStack: [] });
    const failed = drawing((turnOff) => {
      turnOff();
      throw new Error("STAMPS_JSON");
    });
    expect(failed).toEqual({ drawn: { m_aStack: [] }, AscCommon: ON });
  });
});
