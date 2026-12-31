'use client'

import { use, useMemo } from 'react'
import type { Locale } from '../../i18n/locale'
import { markerDirectoryEntries, type regionDirectoryEntries } from '../../lib/regionDirectory'
import type { RegionMarkerItem } from '../../lib/regionDisplayItems'
import { koreanDetailLabel, regionText } from './regionText'

export type DistrictDirectoryData = Promise<ReturnType<typeof regionDirectoryEntries> | null>

export function DistrictCount({ directory, liveCount, locale }: {
  directory?: DistrictDirectoryData; liveCount?: number; locale: Locale
}) {
  const count = liveCount ?? (directory ? use(directory)?.length : undefined)
  if (count == null) return null
  return <span className="region-hero-count">{regionText(locale).totalCount.replace('{count}', count.toLocaleString(locale))}</span>
}

export function DistrictDirectory({ directory, markers, locale, mapFailed }: {
  directory?: DistrictDirectoryData; markers: RegionMarkerItem[] | null; locale: Locale; mapFailed: boolean
}) {
  const t = regionText(locale)
  // Stream the server list first. Once the map has data, use its exact rows
  // even if the district changed between the two reads or is now empty.
  const serverLinks = markers === null && directory ? use(directory) : null
  const links = useMemo(() => {
    return markers ? markerDirectoryEntries(markers, locale) : serverLinks
  }, [serverLinks, markers, locale])
  if (!links?.length) return null
  return <details className="region-facility-directory" open={mapFailed}>
    <summary>{t.restroomList} ({links.length.toLocaleString(locale)})</summary>
    <nav aria-label={t.nearby}><ul>{links.map(link =>
      <li key={link.id}><a href={link.href} hrefLang={link.detailLocale !== locale ? link.detailLocale : undefined}>{link.name}
        {link.detailLocale !== locale && <small className="region-link-language">{koreanDetailLabel[locale]}</small>}
      </a></li>)}</ul></nav>
  </details>
}
