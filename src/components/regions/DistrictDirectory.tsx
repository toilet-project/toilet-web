'use client'

import { use, useEffect, useMemo, useState } from 'react'
import type { Locale } from '../../i18n/locale'
import { localizedPublicPath } from '../../i18n/routes'
import { markerDirectoryEntries, type regionDirectoryEntries } from '../../lib/regionDirectory'
import type { RegionMarkerItem } from '../../lib/regionDisplayItems'
import { boundaryText, koreanDetailLabel, regionText } from './regionText'

type DirectoryLinks = ReturnType<typeof regionDirectoryEntries>
export type DistrictDirectoryData = Promise<DirectoryLinks | null>

function FacilityLinks({ links, locale }: { links: DirectoryLinks; locale: Locale }) {
  return <ul>{links.map(link =>
    <li key={link.id}><a href={link.href} hrefLang={link.detailLocale !== locale ? link.detailLocale : undefined}>{link.name}
      {link.detailLocale !== locale && <small className="region-link-language">{koreanDetailLabel[locale]}</small>}
    </a></li>)}</ul>
}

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
    <nav aria-label={t.nearby}><FacilityLinks links={links} locale={locale} /></nav>
  </details>
}

async function fetchBoundaryLinks(code: string, locale: Locale, signal: AbortSignal) {
  const response = await fetch(`/api/public/region-boundary-links/${code}?locale=${locale}`, { cache: 'no-store', signal })
  if (!response.ok) return []
  const { links } = await response.json() as { links: DirectoryLinks }
  if (!Array.isArray(links) || !links.every(link =>
    Number.isSafeInteger(link?.id) && link.id > 0 && typeof link.name === 'string' && link.name.trim() &&
    (link.detailLocale === locale || link.detailLocale === 'ko') &&
    link.href === localizedPublicPath(`/toilet/${link.id}`, link.detailLocale))) return []
  return links
}

// Native atlas navigation changes the URL without a new server component.
// The parent remounts this directory for each district and language.
export function BoundaryDirectory({ code, locale, directory }: {
  code: string; locale: Locale; directory?: DistrictDirectoryData
}) {
  const serverLinks = directory ? use(directory) : null
  const [liveLinks, setLiveLinks] = useState<DirectoryLinks>([])
  useEffect(() => {
    if (serverLinks) return
    const controller = new AbortController()
    const timeout = window.setTimeout(() => controller.abort(), 12_000)
    void fetchBoundaryLinks(code, locale, controller.signal).then(rows => {
      if (!controller.signal.aborted) setLiveLinks(rows)
    }).catch(() => {}).finally(() => window.clearTimeout(timeout))
    return () => { window.clearTimeout(timeout); controller.abort() }
  }, [code, locale, serverLinks])

  const links = serverLinks ?? liveLinks
  if (!links.length) return null
  const { title, note } = boundaryText[locale]
  return <details className="region-boundary-directory">
    <summary>{title} ({links.length.toLocaleString(locale)})</summary>
    <nav aria-label={title}><p>{note}</p><FacilityLinks links={links} locale={locale} /></nav>
  </details>
}
