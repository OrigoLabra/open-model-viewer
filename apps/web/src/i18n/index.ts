/* This Source Code Form is subject to the terms of the Mozilla Public License, v. 2.0. If a copy of the MPL was not
 * distributed with this file, You can obtain one at https://mozilla.org/MPL/2.0/. */
// The interface's words: i18next with both languages bundled (nothing is loaded at run time). Components use only this
// module, never react-i18next directly, so the library can be swapped in one file. The takeoff's own words (column and
// class names) come from @open-model-viewer/takeoff's LABELS in the same language.
import { LABELS, type Labels, type Lang } from "@open-model-viewer/takeoff";
import i18next from "i18next";
import { initReactI18next, useTranslation } from "react-i18next";
import en from "../locales/en.json";
import fi from "../locales/fi.json";
import { setUi, ui, useUi } from "../store.ts";

export const LANGS: readonly Lang[] = ["en", "fi"];
export const resources = { en: { translation: en }, fi: { translation: fi } } as const;

declare module "i18next" {
  interface CustomTypeOptions {
    defaultNS: "translation";
    resources: { translation: typeof en };
  }
}

void i18next.use(initReactI18next).init({
  resources,
  lng: ui().lang,
  fallbackLng: "en",
  interpolation: { escapeValue: false }, // React escapes
  initAsync: false,
});

useUi.subscribe((s, prev) => {
  if (s.lang !== prev.lang) void i18next.changeLanguage(s.lang);
});

/** Translates outside React (the session, toasts). */
export const t = i18next.t.bind(i18next) as typeof i18next.t;

/** The user's choice (the FI | EN switch): remembered. */
export const setLang = (lang: Lang) => setUi({ lang, langSet: true });

/** The words in the chosen language: `t` for the interface, `L` for the takeoff's labels. */
export function useT() {
  const { t } = useTranslation();
  const lang = useUi((s) => s.lang);
  return { t, L: LABELS[lang] as Labels, lang };
}

const fmts = new Map<string, Intl.NumberFormat>();
/** A number in the active language's notation (1 234,5 in Finnish). */
export function formatNumber(v: number, opts: Intl.NumberFormatOptions = {}): string {
  const locale = LABELS[ui().lang].locale;
  const k = `${locale}|${JSON.stringify(opts)}`;
  let f = fmts.get(k);
  if (!f) fmts.set(k, (f = new Intl.NumberFormat(locale, opts)));
  return f.format(v);
}

const SET_NAMES = new Set(Object.keys(en.inspector.set));
/** A set's name as shown: the reader's own names (Type, Material …) in the language, the model's names as they are. */
export function setName(s: { name: string; kind: string }): string {
  return (s.kind !== "pset" || s.name === "Properties") && SET_NAMES.has(s.name)
    ? t(`inspector.set.${s.name as keyof typeof en.inspector.set}`)
    : s.name;
}
