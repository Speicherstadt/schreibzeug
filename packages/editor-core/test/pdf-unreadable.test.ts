import { describe, expect, it } from "vitest";
import {
  keepSignatureFields,
  MOST_REREAD,
  readDespiteUnreadable,
  readStampsWithoutDrawing,
  saveDespiteUnreadable,
  skipUnreadableDetails,
} from "../src/pdf-unreadable";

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

describe("a file with very many unreadable annotations", () => {
  it("tries the known details first, and gives up after a fixed number", () => {
    const { reads, read } = reading("LE");
    for (const _ of Array.from({ length: MOST_REREAD })) read({ ...POLYGON }, "doc");
    expect(reads.length).toBe(2 * MOST_REREAD);
    expect(() => read(POLYGON, "doc")).toThrow("LE");
    expect(reads.length).toBe(2 * MOST_REREAD + 1);
  });
});

describe("saveDespiteUnreadable", () => {
  const NOTE: Info = { type: 0, page: 0, rect: {}, AP: { i: 7 } };

  /** Ein Fenster, in das die Engine NOTE liest; `failing` lässt das Lesen ins Dokument oder aus der Datei scheitern. */
  const windowWith = () => {
    const failing = { document: false, file: false };
    const prototype = {
      CreateStampRender: () => null,
      private_AddAnnotsByInfo: (_infos: Info[]) => {
        if (failing.document) throw new Error("document");
      },
    };
    const nativeFile = {
      getAnnotationsInfo: (): Info[] => {
        if (failing.file) throw new Error("file");
        return [];
      },
    };
    const save = () => nativeFile.getAnnotationsInfo();
    const renderer = { file: { nativeFile }, Save: save, SaveForSplit: save };
    const win = {
      AscCommon: historyOf().AscCommon,
      AscPDF: {
        CPDFDoc: { prototype },
        CAnnotationStamp: { prototype: { SetRenderStructure: () => {} } },
        ReadAnnotFromJSON: () => ({}),
      },
    } as never;
    readDespiteUnreadable(win);
    saveDespiteUnreadable(win, { getDocumentRenderer: () => renderer } as never);
    return {
      failing,
      renderer,
      nativeFile,
      open: (infos = [NOTE]) => prototype.private_AddAnnotsByInfo(infos),
    };
  };

  it("takes what was read on opening if the file cannot be read again, and only while saving", () => {
    const { failing, renderer, nativeFile, open } = windowWith();
    open();
    expect(renderer.Save()).toEqual([]);
    failing.file = true;
    expect(renderer.Save()).toEqual([NOTE]);
    expect(renderer.SaveForSplit()).toEqual([NOTE]);
    expect(() => nativeFile.getAnnotationsInfo()).toThrow("file");
  });

  it("still knows the annotations of the file after pages were appended", () => {
    const { failing, renderer, open } = windowWith();
    const appended: Info = { ...NOTE, page: 1, AP: { i: 16 } };
    open();
    open([appended]);
    failing.file = true;
    expect(renderer.Save()).toEqual([NOTE, appended]);
  });

  it("does not take annotations that never came into the document: they would be deleted", () => {
    const { failing, renderer, open } = windowWith();
    failing.document = true;
    expect(open).toThrow("document");
    failing.file = true;
    expect(() => renderer.Save()).toThrow("file");
  });
});

describe("keepSignatureFields", () => {
  it("lets the engine write a signature field without anything coming out", () => {
    const prototype: { WriteToBinary?: (memory: object) => void } = {};
    keepSignatureFields({ AscPDF: { CSignatureField: { prototype } } } as never);
    const written: unknown[] = [];
    expect(prototype.WriteToBinary).toBeTypeOf("function");
    prototype.WriteToBinary?.({ WriteByte: (byte: number) => written.push(byte) });
    expect(written).toEqual([]);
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
