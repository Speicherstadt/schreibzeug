import { useEffect } from "react";

/** Der Titel des Tabs, solange die Seite offen ist; danach der davor. */
export const useDocumentTitle = (title: string) => {
  useEffect(() => {
    const before = document.title;
    document.title = title;
    return () => {
      document.title = before;
    };
  }, [title]);
};

/**
 * Der Titel einer Seite der App, das Besondere zuerst (WCAG 2.4.2): So sind Tabs und Verlauf zu
 * unterscheiden, und ein Screenreader sagt, wo man ist. Die Gastseite nennt die App nicht (signing/sign-page.tsx).
 */
export const usePageTitle = (page: string) => useDocumentTitle(`${page} – Schreibzeug`);
