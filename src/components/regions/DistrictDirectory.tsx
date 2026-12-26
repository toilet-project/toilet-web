'use client'

import { use, useMemo } from 'react'
import type { Locale } from '../../i18n/locale'
import { markerDirectoryEntries, type regionDirectoryEntries } from '../../lib/regionDirectory'
import type { RegionMarkerItem } from '../../lib/regionDisplayItems'
import { regionText } from './regionText'

export type DistrictDirectoryData = Promise<ReturnType<typeof regionDirectoryEntries> | null>

export function DistrictDirectory({ directory, markers, locale, districtCode, mapFailed }: {
  directory?: DistrictDirectoryData; markers: RegionMarkerItem[] | null; locale: Locale; districtCode: string; mapFailed: boolean
}) {
  const t = regionText(locale)
  // Direct visits stream links from the server. In-place navigation has only
  // markers, which can also recover a failed server read for the same district.
  const serverLinks = directory ? use(directory) : null
  const links = useMemo(() => {
    if (serverLinks?.length) return serverLinks
    return markers && markerDirectoryEntries(markers, locale, districtCode)
  }, [serverLinks, markers, locale, districtCode])
  if (!links?.length) return null
  return <details className="region-facility-directory" open={mapFailed}>
    <summary>{t.restroomList} ({links.length.toLocaleString(locale)})</summary>
    <nav aria-label={t.nearby}><ul>{links.map(link =>
      <li key={link.id}><a href={link.href}>{link.name}</a></li>)}</ul></nav>
  </details>
}
