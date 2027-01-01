import { redirect } from "@speicherstadt/docs/redirect";
import { REPO, SITE } from "../site.ts";

// How the engine works is for developers and lives only in the repository; its old address keeps working
export const GET = () =>
  redirect({
    site: SITE,
    title: "The editing engine of Schreibzeug",
    target: `${REPO}/blob/main/docs/internals/engine.md`,
  });
