import { LOCALE_OPTIONS, type Locale } from '../i18n/locale'

/** The trigger and each option expose the language name in their accessible labels. */
export function LanguageFlag({ locale }: { locale: Locale }) {
  const { flag } = LOCALE_OPTIONS.find(option => option.locale === locale)!
  return <span className="language-selector-flag" aria-hidden="true" style={{ backgroundImage: `url(${flag})` }} />
}
