import type { ToiletMapItemResponse } from '../api/toilets.ts'
import type { Locale } from '../i18n/locale.ts'
import { toiletDirectoryNames } from '../i18n/toiletTranslations.ts'
import type { RegionMarkerItem } from './regionDisplayItems.ts'
import { districtToiletHref } from './regionToiletPath.ts'

function directoryEntries<T extends { id: number }>(items: readonly T[], locale: Locale, districtCode: string,
  names: (item: T, locale: Locale) => Pick<RegionMarkerItem, 'name' | 'canonicalName'>) {
  if (!items.length) return []
  const href = districtToiletHref(locale, districtCode)
  const { compare } = new Intl.Collator(locale)
  return items.map(item => {
    const { name, canonicalName } = names(item, locale)
    return { id: item.id, name, href: href(item.id, canonicalName) }
  }).sort((left, right) => compare(left.name, right.name) || left.id - right.id)
}

/** The exact facility names and links rendered in a district's public directory. */
export function regionDirectoryEntries(toilets: readonly ToiletMapItemResponse[], locale: Locale, districtCode: string) {
  return directoryEntries(toilets, locale, districtCode, toiletDirectoryNames)
}

/** The map response already includes localized display names and permanent URL names. */
export function markerDirectoryEntries(markers: readonly RegionMarkerItem[], locale: Locale, districtCode: string) {
  return directoryEntries(markers, locale, districtCode, marker => marker)
}
