import { useFiles } from "../api/context";
import { PageHeader } from "../files/page";
import { m } from "../paraglide/messages";
import { AccessTokens } from "./access-tokens";
import { LanguageSection } from "./language-section";
import { PasswordSection } from "./password-section";
import { StorageSection } from "./storage-section";

/**
 * Die Einstellungen der Person: die Sprache, und auf einem Schreibzeug-Server der Platz ihrer
 * Dateien, das Passwort und die Zugangsschlüssel.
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
        </>
      )}
    </section>
  );
};
