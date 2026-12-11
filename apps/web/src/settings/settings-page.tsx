import { useQuery } from "@tanstack/react-query";
import { useFiles } from "../api/context";
import { PageHeader } from "../files/page";
import { m } from "../paraglide/messages";
import { AccessTokens } from "./access-tokens";
import { AccountsSection } from "./accounts-section";
import { LanguageSection } from "./language-section";
import { PasswordSection } from "./password-section";
import { StorageSection } from "./storage-section";

/** Was nur Admins sehen; der Server prüft es ohnehin bei jeder Anfrage (apps/server src/accounts/routes.ts). */
const AdminSections = () => {
  const { accounts } = useFiles();
  const me = useQuery(accounts.me());
  return me.data?.role === "admin" ? <AccountsSection /> : null;
};

/**
 * Die Einstellungen der Person: die Sprache, und auf einem Schreibzeug-Server der Platz ihrer
 * Dateien, das Passwort, die Zugangsschlüssel und, für Admins, die Konten.
 */
export const SettingsPage = () => {
  const { info } = useFiles();
  return (
    <section className="flex flex-col gap-6" aria-label={m.settings_title()}>
      <PageHeader title={m.settings_title()} />
      <LanguageSection />
      {info.mode === "server" && (
        <>
          <StorageSection />
          <PasswordSection />
          <AccessTokens />
          <AdminSections />
        </>
      )}
    </section>
  );
};
