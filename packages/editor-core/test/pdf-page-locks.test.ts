import { expect, it } from "vitest";
import { keepPageLocks } from "../src/pdf-page-locks";

const change = () => ({ prototype: { CreateReverseChange: (): object | null => ({}) } });

it("keeps the locks of a page, and leaves every other change to the engine", () => {
  const [pages, locks, owner] = [change(), change(), change()];
  keepPageLocks({
    historyitem_PDF_Document_PageLocks: 8,
    historyitem_PDF_PropLocker_ObjectId: 9,
    changesFactory: { 4: pages, 8: locks, 9: owner },
  });
  expect([pages, locks, owner].map(({ prototype }) => prototype.CreateReverseChange())).toEqual([
    {},
    null,
    null,
  ]);
});
