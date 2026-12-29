import { ENGLISH_UI_ENABLED } from './feature.ts'
import { SUPPORTED_LOCALES, type Locale } from './locale.ts'
import { localizedPublicPath } from './routes.ts'

// Only routes whose complete content exists in every enabled language.
// Regional slugs and facilities have their own eligibility and URL rules.
const previewPaths = ['/', '/policies/terms', '/policies/privacy', '/policies/location'] as const
export const publicPagePaths = [...previewPaths, '/map', '/policies/all', '/growth/ranks', '/growth/levels'] as const
type PublicPagePath = typeof publicPagePaths[number]

function publicLanguages(indexable: boolean, foreignUi: boolean): readonly Locale[] {
  return indexable && foreignUi ? SUPPORTED_LOCALES : ['ko']
}

export function publicPageSignals(path: PublicPagePath, locale: Locale,
  indexable = process.env.SITE_INDEXABLE === 'true', foreignUi = ENGLISH_UI_ENABLED) {
  const locales = publicLanguages(indexable, foreignUi)
  const eligible = indexable && locales.includes(locale)
  const languages = eligible && locales.length > 1
    ? Object.fromEntries(locales.map(language => [language, localizedPublicPath(path, language)!]))
    : undefined
  return {
    alternates: { canonical: localizedPublicPath(path, locale)!, languages },
    robots: { index: eligible, follow: eligible },
  }
}

export function publicSitemapPaths(indexable = process.env.SITE_INDEXABLE === 'true', foreignUi = ENGLISH_UI_ENABLED) {
  const paths = indexable ? publicPagePaths : previewPaths
  return publicLanguages(indexable, foreignUi).flatMap(locale => paths.map(path => localizedPublicPath(path, locale)!))
}
