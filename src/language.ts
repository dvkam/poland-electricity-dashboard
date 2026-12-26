import { createContext, useContext } from "react";

export type Language = "pl" | "en";
export const LanguageContext = createContext<Language>("pl");
export const languageKey = "prad-polski.language";

export function detectLanguage(preferred: string, saved?: string | null): Language {
  if (saved === "pl" || saved === "en") return saved;
  return /^pl(?:-|$)/i.test(preferred) ? "pl" : "en";
}

export function initialLanguage(): Language {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(languageKey);
  } catch {
    // The browser may have disabled storage. Keep the choice in this tab.
  }
  return detectLanguage(navigator.languages?.[0] || navigator.language, saved);
}

export const t = <T>(polish: T, _english: T): T => polish;
const english: typeof t = (_polish, text) => text;

export function useTranslation() {
  return useContext(LanguageContext) === "pl" ? t : english;
}
