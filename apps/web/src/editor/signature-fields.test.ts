import { describe, expect, it } from "vitest";
import {
  addedFieldPoint,
  changeField,
  FIELD_HEIGHT,
  FIELD_WIDTH,
  fieldAt,
  moveField,
  moveSigner,
  placedOn,
  problemOf,
  turnOf,
} from "./signature-fields";

/** Wo ein Unterschriftsfeld landet und wie es sich verschiebt. */

describe("fields on a page", () => {
  it("are placed with their middle where the page was clicked", () => {
    // A4 hochkant (595 × 842): Seitenverhältnis 0,7067; Höhe 0,07 · 0,7067 = 0,04947 der Seite.
    const field = fieldAt(1, { x: 0.5, y: 0.5 }, 595 / 842);
    expect(field).toEqual({ page: 1, x: 0.35, y: 0.47527, width: FIELD_WIDTH, height: 0.04947 });
  });

  it("keep the same shape on a page lying sideways: flatter as a share of its height", () => {
    const field = fieldAt(0, { x: 0.5, y: 0.5 }, 842 / 595);
    expect(field.height).toBeCloseTo(FIELD_HEIGHT * (842 / 595), 4);
  });

  it("stay whole on the page at its edges", () => {
    expect(fieldAt(0, { x: 0, y: 0 }, 1)).toMatchObject({ x: 0, y: 0 });
    const corner = fieldAt(0, { x: 1, y: 1 }, 1);
    expect(corner.x + corner.width).toBeCloseTo(1, 5);
    expect(corner.y + corner.height).toBeCloseTo(1, 5);
  });

  it("move, but not off the page", () => {
    const field = fieldAt(0, { x: 0.5, y: 0.5 }, 1);
    expect(moveField(field, 0.1, -0.1)).toMatchObject({ x: 0.45, y: 0.365 });
    expect(moveField(field, 5, 5)).toMatchObject({ x: 0.7, y: 0.93 });
    expect(moveField(field, -5, -5)).toMatchObject({ x: 0, y: 0 });
  });
});

describe("the people of a request", () => {
  const field = { page: 0, x: 0.1, y: 0.1, width: 0.3, height: 0.05 };
  it("say what is missing, the first gap first", () => {
    expect(problemOf({ name: " ", email: "a@b.de", fields: [field] })).toBe("name");
    expect(problemOf({ name: "Anna", email: "anna@", fields: [field] })).toBe("email");
    expect(problemOf({ name: "Anna", email: "anna@example.org", fields: [] })).toBe("fields");
    expect(problemOf({ name: "Anna", email: "anna@example.org", fields: [field] })).toBeNull();
  });

  it("need no address, but one that is given has to be one (#106)", () => {
    expect(problemOf({ name: "Anna", email: "", fields: [field] })).toBeNull();
    expect(problemOf({ name: "Anna", email: "", fields: [] })).toBe("fields");
    expect(problemOf({ name: "Anna", email: "anna", fields: [field] })).toBe("email");
  });

  it("show the fields of one page and change or remove one", () => {
    const signers = [
      { name: "Anna", email: "", fields: [field, { ...field, page: 1 }] },
      { name: "", email: "", fields: [{ ...field, x: 0.5 }] },
    ];
    const placed = placedOn(signers, 0, (signer, at) => signer.name || `Person ${at + 1}`);
    expect(placed.map(({ signer, index, name }) => [signer, index, name])).toEqual([
      [0, 0, "Anna"],
      [1, 0, "Person 2"],
    ]);
    const moved = changeField(signers, { signer: 1, index: 0 }, (current) => moveField(current, 0.1, 0));
    expect(moved[1]?.fields[0]?.x).toBeCloseTo(0.6, 5);
    expect(changeField(signers, { signer: 0, index: 1 }, () => null)[0]?.fields).toEqual([field]);
  });

  it("move a person up or down, and stay where they are at either end", () => {
    const people = ["Anna", "Bernd", "Clara"].map((name) => ({ name, email: "", fields: [] }));
    expect(moveSigner(people, 2, -1).map((signer) => signer.name)).toEqual(["Anna", "Clara", "Bernd"]);
    expect(moveSigner(people, 0, 1).map((signer) => signer.name)).toEqual(["Bernd", "Anna", "Clara"]);
    expect(moveSigner(people, 0, -1)).toBe(people);
    expect(moveSigner(people, 2, 1)).toBe(people);
  });

  it("say whose turn it is in an open request in order: the first who has not signed", () => {
    const signers = [
      { status: "signed" as const },
      { status: "pending" as const },
      { status: "pending" as const },
    ];
    expect(turnOf({ status: "open", ordered: true, signers })).toBe(1);
    expect(turnOf({ status: "open", ordered: false, signers })).toBeNull();
    expect(turnOf({ status: "expired", ordered: true, signers })).toBeNull();
  });

  it("put each added field one step above the last, so two never lie on top of each other", () => {
    expect(addedFieldPoint(0)).toEqual({ x: 0.75, y: 0.85 });
    expect(addedFieldPoint(1).y).toBeCloseTo(0.75, 5);
    expect(addedFieldPoint(6)).toEqual(addedFieldPoint(0));
  });
});
