// The documentation was German under /de/ once, and the tour was called entdecken.html: links shared back then keep
// working. Here are those without a page in docs/. Every other address under /de/ is a German page (docs/de/) or shows
// the English one with a notice, which Starlight builds itself and which would win over an entry here.
import { redirect } from "@speicherstadt/docs/redirect";
import { SITE } from "../../site.ts";

const TARGETS: Record<string, string> = {
  engine: "../engine.html",
  // The old tour: now the German home page
  entdecken: "./",
};

export const getStaticPaths = () => Object.keys(TARGETS).map((page) => ({ params: { page } }));

export const GET = ({ params }: { params: { page: string } }) =>
  redirect({ site: SITE, title: "Schreibzeug", target: TARGETS[params.page] ?? "./" });
