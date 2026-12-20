import { isLocale, localeMetadata, locales } from "@agentstudio/i18n";
import { useI18n } from "./use-i18n";

export function LanguageSettings() {
  const { preference, setPreference, t } = useI18n();
  return (
    <section className="im-preferences" data-testid="personal-language-settings">
      <h3>{t("settings.language")}</h3>
      <label className="im-field language-field">
        {t("settings.displayLanguage")}
        <select
          data-testid="personal-language-select"
          value={preference}
          onChange={(event) => {
            const value = event.target.value;
            if (value === "system" || isLocale(value)) setPreference(value);
          }}
        >
          <option value="system">{t("settings.followSystem")}</option>
          {locales.map((locale) => (
            <option key={locale} value={locale}>
              {localeMetadata[locale].nativeName}
            </option>
          ))}
        </select>
      </label>
      <p className="section-intro">{t("settings.languageHint")}</p>
    </section>
  );
}
