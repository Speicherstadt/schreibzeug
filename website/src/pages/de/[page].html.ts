// The documentation was German under /de/ once, and the tour was called entdecken.html: links shared back then keep
// working, each to the same page in English.
import { redirect } from "@speicherstadt/docs/redirect";
import { SITE } from "../../site.ts";

const PAGES = [
  "accessibility",
  "accounts",
  "architecture",
  "collaboration",
  "desktop",
  "development",
  "e-invoice",
  "engine",
  "entdecken",
  "files",
  "hosted",
  "index",
  "installation",
  "kontext",
  "mcp",
  "overview",
  "pdf",
  "text",
];

export const getStaticPaths = () => PAGES.map((page) => ({ params: { page } }));

export const GET = ({ params }: { params: { page: string } }) =>
  redirect({
    site: SITE,
    title: "Schreibzeug",
    target: ["index", "entdecken"].includes(params.page) ? "../" : `../${params.page}.html`,
  });
