import { useEffect, useState, type ReactNode } from "react";
import { I18nProvider, useI18n } from "../i18n";
import { saveStoredLanguage, type AppLanguage } from "../lib/language";

/**
 * The app's language provider, opened in `language` the way the app opens in
 * one — the device's stored choice — and switched the way a signed-in
 * account's language is applied (`setLanguage`) when `language` changes.
 */
export function InLanguage({ language, children }: { language: AppLanguage; children: ReactNode }) {
  // Stored before the provider below reads it on mount.
  useState(() => saveStoredLanguage(language));
  return (
    <I18nProvider>
      <Follow language={language} />
      {children}
    </I18nProvider>
  );
}

function Follow({ language }: { language: AppLanguage }) {
  const { setLanguage } = useI18n();
  useEffect(() => setLanguage(language), [language, setLanguage]);
  return null;
}
