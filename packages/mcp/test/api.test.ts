import type { PutShare } from "@schreibzeug/files-api";
import { describe, expect, it } from "vitest";
import { withJson } from "../src/api";

describe("withJson", () => {
  it("sends the body as JSON", async () => {
    const init = withJson<PutShare>("PUT", { email: "anna@example.org", role: "view" });
    expect(init.method).toBe("PUT");
    expect(new Headers(init.headers).get("content-type")).toBe("application/json");
    expect(JSON.parse(String(init.body))).toEqual({ email: "anna@example.org", role: "view" });
  });

  it("takes only a body of the route's input type (checked by tsc)", () => {
    const typed = () => [
      // @ts-expect-error a share gives "edit" or "view", never "owner"
      withJson<PutShare>("PUT", { email: "anna@example.org", role: "owner" }),
      // @ts-expect-error a body without its input type from files-api goes out unchecked
      withJson("PUT", { email: "anna@example.org", role: "view" }),
    ];
    expect(typed).toBeTypeOf("function");
  });
});
