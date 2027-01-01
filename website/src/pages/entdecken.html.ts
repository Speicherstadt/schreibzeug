// The tour's old address (the start page today)
import { redirect } from "@speicherstadt/docs/redirect";
import { SITE } from "../site.ts";

export const GET = () => redirect({ site: SITE, title: "Schreibzeug", target: "./" });
