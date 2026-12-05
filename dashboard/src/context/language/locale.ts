import { english } from './english';
import { douyinEnglish } from './english-douyin';

export type Language = 'zh-CN' | 'en-US';
const storageKey = 'app-language';
let activeLanguage: Language = 'zh-CN';
const catalog = { ...english, ...douyinEnglish };

if (typeof window !== 'undefined') {
  try {
    if (window.localStorage.getItem(storageKey) === 'en-US') activeLanguage = 'en-US';
  } catch {
    // Browser storage can be unavailable in private or embedded sessions.
  }
}

export const getUiLanguage = () => activeLanguage;

export function setUiLanguage(language: Language) {
  activeLanguage = language;
  try { window.localStorage.setItem(storageKey, language); } catch { /* keep the in-memory preference */ }
  document.documentElement.lang = language;
}

export function tr(message: string, values?: readonly unknown[]): string {
  const localized = activeLanguage === 'en-US' && Object.prototype.hasOwnProperty.call(catalog, message) ? catalog[message] : message;
  return values ? localized.replace(/\{(\d+)\}/g, (original, index: string) => Number(index) < values.length
    ? String(values[Number(index)]) : original) : localized;
}
