import type { ToiletMapItemResponse } from '../api/toilets.ts'
import type { Locale } from '../i18n/locale.ts'
import { toiletDirectoryNames } from '../i18n/toiletTranslations.ts'
import type { RegionMarkerItem } from './regionDisplayItems.ts'
import { districtToiletHref } from './regionToiletPath.ts'
import { districtForToilet } from './regions.ts'

type Location = Pick<ToiletMapItemResponse, 'id' | 'latitude' | 'longitude'>
type Labels = Pick<RegionMarkerItem, 'name' | 'canonicalName' | 'detailLocale'>

// The map clips to a precise polygon. Only the detail route resolver determines
// the URL, including boundary corrections and sites without a district slug.
function districtCode(item: Location) {
  return districtForToilet(item.id, item.longitude, item.latitude)?.code ?? ''
}

function linkBuilder() {
  const paths = new Map<string, ReturnType<typeof districtToiletHref>>()
  return (item: Location, labels: Labels, code: string) => {
    const key = labels.detailLocale + code
    let href = paths.get(key)
    if (!href) {
      href = districtToiletHref(labels.detailLocale, code)
      paths.set(key, href)
    }
    return { id: item.id, name: labels.name, href: href(item.id, labels.canonicalName), detailLocale: labels.detailLocale }
  }
}

export function markerDetailLink(marker: RegionMarkerItem) {
  return linkBuilder()(marker, marker, districtCode(marker))
}

function directoryFor<T extends Location>(items: readonly T[], names: (item: T, locale: Locale) => Labels) {
  // A single IndexNow comparison renders every language of the same snapshot.
  const codes = items.map(districtCode)
  const link = linkBuilder()
  return (locale: Locale) => {
    if (!items.length) return []
    const { compare } = new Intl.Collator(locale)
    return items.map((item, index) => link(item, names(item, locale), codes[index]))
      .sort((left, right) => compare(left.name, right.name) || left.id - right.id)
  }
}

export function regionDirectoryFor(toilets: readonly ToiletMapItemResponse[]) {
  return directoryFor(toilets, toiletDirectoryNames)
}

/** The exact facility names and links rendered in a district's public directory. */
export function regionDirectoryEntries(toilets: readonly ToiletMapItemResponse[], locale: Locale) {
  return regionDirectoryFor(toilets)(locale)
}

/** The map response already includes localized display names and permanent URL names. */
export function markerDirectoryEntries(markers: readonly RegionMarkerItem[], locale: Locale) {
  return directoryFor(markers, marker => marker)(locale)
}
