import { defineCollection } from "astro:content";
import { titles } from "@speicherstadt/docs";
import { docsLoader, pageSchema } from "@speicherstadt/docs/content";
import { nav } from "./nav.ts";
import { LANGUAGES } from "./site.ts";

// docs/*.md, one `x.md` per page, and the few German pages in docs/de/
export const collections = {
  docs: defineCollection({
    loader: docsLoader({ titles: titles(nav, Object.keys(LANGUAGES)), pattern: ["*.md", "de/*.md"] }),
    schema: pageSchema,
  }),
};
