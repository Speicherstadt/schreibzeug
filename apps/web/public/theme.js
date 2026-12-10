// Hell oder dunkel wie das Gerät, vor dem ersten Zeichnen; in Kontexts Frame entscheidet Kontext
// (src/embed/bridge.tsx setzt data-theme-source="kontext"). Eine eigene Datei statt inline in
// index.html: Die Content-Security-Policy (apps/server/src/security-headers.ts) führt kein
// Inline-Skript aus.
(() => {
  const root = document.documentElement;
  const dark = matchMedia("(prefers-color-scheme: dark)");
  const apply = () => {
    if (root.dataset.themeSource !== "kontext") root.dataset.theme = dark.matches ? "dark" : "light";
  };
  apply();
  dark.addEventListener("change", apply);
})();
