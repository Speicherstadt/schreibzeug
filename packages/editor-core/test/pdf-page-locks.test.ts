import { expect, it } from "vitest";
import { keepPageLocks } from "../src/pdf-page-locks";

it("keeps the locks of a page, and leaves every other change to the engine", () => {
  class Change {
    CreateReverseChange(): object | null {
      return {};
    }
  }
  const [Locks, Owner, Pages] = [class extends Change {}, class extends Change {}, class extends Change {}];
  keepPageLocks({
    AscDFH: {
      historyitem_PDF_Document_PageLocks: 8,
      historyitem_PDF_PropLocker_ObjectId: 9,
      changesFactory: { 4: Pages, 8: Locks, 9: Owner },
    },
  });
  expect([Locks, Owner, Pages].map((Type) => new Type().CreateReverseChange())).toEqual([null, null, {}]);
});
