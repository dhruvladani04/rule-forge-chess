import { en } from "./en.js";

export type StringKey = keyof typeof en;
export type Strings = Record<StringKey, string>;

const catalogs: Record<string, Strings> = { en };

/** Look up UI text. Falls back to English; a second locale just adds another catalog. */
export function t(key: StringKey, locale = "en"): string {
  return (catalogs[locale] ?? en)[key];
}
