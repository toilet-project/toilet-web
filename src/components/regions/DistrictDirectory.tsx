'use client'

import { use, useMemo } from 'react'
import type { Locale } from '../../i18n/locale'
import { markerDirectoryEntries, type regionDirectoryEntries } from '../../lib/regionDirectory'
import type { RegionMarkerItem } from '../../lib/regionDisplayItems'
import { koreanDetailLabel, regionText } from './regionText'

export type DistrictDirectoryData = Promise<ReturnType<typeof regionDirectoryEntries> | null>

export function DistrictDirectory({ directory, markers, locale, mapFailed }: {
  directory?: DistrictDirectoryData; markers: RegionMarkerItem[] | null; locale: Locale; mapFailed: boolean
}) {
  const t = regionText(locale)
  // Direct visits stream links from the server. In-place navigation has only
  // markers, which can also recover a failed server read for the same district.
  const serverLinks = directory ? use(directory) : null
  const links = useMemo(() => {
    return serverLinks ?? (markers && markerDirectoryEntries(markers, locale))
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
