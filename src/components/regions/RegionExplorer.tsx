'use client'

import Link from 'next/link'
import { Suspense, useCallback, useEffect, useState, type MouseEvent } from 'react'
import { usePathname } from 'next/navigation'
import type { Locale } from '../../i18n/locale'
import { SUPPORTED_LOCALES } from '../../i18n/locale'
import { useLocale } from '../../i18n/context'
import { localizedPublicPath } from '../../i18n/routes'
import { regionSeoCopy } from '../../i18n/regionSeoCopy'
import { safeJsonLd, SITE_ORIGIN } from '../../lib/seo'
import { atlasRegions, localizedRegionPath, regionName, regionSnapshot } from '../../lib/regions'
import { regionNavigationTarget } from '../../lib/regionNavigation'
import { preloadRegion } from '../../lib/regionNavigationClient'
import outlineAssets from '../../../data/regions/outline-assets.json' with { type: 'json' }
import { RegionPicker } from './RegionPicker'
import { SeoulLocationCredit } from '../SeoulLocationCredit'
import { RegionAtlas } from './RegionAtlas'
import { DistrictMapData } from './DistrictMapData'
import { BoundaryDirectory, DistrictCount, type DistrictDirectoryData } from './DistrictDirectory'
import { regionText } from './regionText'
import { shareText } from '../../i18n/share'

function RegionLink({ url, locale }: { url: string; locale: Locale }) {
  const text = shareText[locale]
  const [copied, setCopied] = useState(false)
  useEffect(() => {
    if (!copied) return
    const timer = window.setTimeout(() => setCopied(false), 2400)
    return () => window.clearTimeout(timer)
  }, [copied])
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      // Embedded browsers may disallow clipboard access. Offer a selectable URL.
      window.prompt(text.copy, url)
    }
  }
  return <button type="button" className="region-link" onClick={copyLink} aria-label={text.copy} title={text.copy}>
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
      <path d={copied ? 'M4 12l5 5L20 6' : 'M10 13a5 5 0 0 0 7 0l4-4a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-4 4a5 5 0 0 0 7 7l2-2'} />
    </svg>
    <span>{text.copy}</span>
    <span role="status">{copied && text.copied}</span>
  </button>
}

export function RegionExplorer({ initialLocale, initialHref, initialDistrictCode, directory, boundaryDistrictCodes, boundaryDirectory }: {
  initialLocale: Locale; initialHref: string; initialDistrictCode?: string; directory?: DistrictDirectoryData
  boundaryDistrictCodes: readonly string[]; boundaryDirectory?: DistrictDirectoryData
}) {
  const locale = useLocale(), pathname = usePathname()
  const target = regionNavigationTarget(pathname ?? initialHref) ?? regionNavigationTarget(initialHref)!
  const { province, district } = target
  const path = localizedRegionPath(locale, province?.code, district?.code)
  useEffect(() => { preloadRegion(target.href) }, [target.href])
  function navigate(event: MouseEvent<HTMLElement>) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
    const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null
    if (!anchor || anchor.getAttribute('target') && anchor.getAttribute('target') !== '_self' || anchor.hasAttribute('download')) return
    // A failed marker request needs the district's server-rendered directory.
    if (anchor.hasAttribute('data-server-directory')) return
    // The atlas owns its drag-versus-tap guard. Let its SVG handler run before
    // navigating, otherwise releasing a drag over a region follows its link.
    if (anchor.closest('svg.region-atlas')) return
    const next = regionNavigationTarget(anchor.getAttribute('href') ?? '')
    if (!next || next.locale !== locale) return
    event.preventDefault(); event.stopPropagation()
    preloadRegion(next.href)
    if (next.href !== target.href) window.history.pushState(null, '', next.href)
  }
  const r = regionText(locale)
  const localized = (raw: string) => localizedPublicPath(raw, locale)!
  const areaName = district ? regionName(district, locale) : province ? regionName(province, locale) : r.nationalMap
  const { title, description } = regionSeoCopy(locale, { province: province ? regionName(province, locale) : undefined, district: district ? regionName(district, locale) : undefined })
  const pageUrl = encodeURI(SITE_ORIGIN + localized(path))
  const breadcrumbs = [
    { name: locale === 'ko' ? '급똥' : 'Geupddong', path: localized('/') },
    { name: r.nationalMap, path: localized('/regions') },
    ...(province ? [{ name: regionName(province, locale), path: localized(localizedRegionPath(locale, province.code)) }] : []),
    ...(district ? [{ name: regionName(district, locale), path: localized(path) }] : []),
  ]
  const structured = { '@context': 'https://schema.org', '@graph': [
    { '@type': 'CollectionPage', '@id': `${pageUrl}#page`, url: pageUrl, name: title, description, inLanguage: locale, breadcrumb: { '@id': `${pageUrl}#breadcrumbs` } },
    { '@type': 'BreadcrumbList', '@id': `${pageUrl}#breadcrumbs`, itemListElement: breadcrumbs.map((item, index) => ({ '@type': 'ListItem', position: index + 1, name: item.name, item: encodeURI(SITE_ORIGIN + item.path) })) },
  ] }
  const isInitialDistrict = initialLocale === locale && initialDistrictCode === district?.code
  const initialDirectory = isInitialDistrict ? directory : undefined
  const [observed, setObserved] = useState<Record<string, number>>({})
  // Reset only the active map count on navigation. A direct visit can stream
  // the original server directory again before its new markers arrive.
  const href = target.href
  // Only use streamed boundary links on first entry. Back navigation must
  // recheck public visibility, even when returning to the initial district.
  const [active, setActive] = useState<{ href: string; count?: number; firstVisit?: boolean }>({ href, firstVisit: true })
  if (active.href !== href) setActive({ href })
  const onMarkerCount = useCallback((code: string, count: number) => {
    setActive(previous => previous.href === href ? { ...previous, count } : previous)
    setObserved(previous => previous[code] === count ? previous : { ...previous, [code]: count })
  }, [href])
  const regions = atlasRegions(province?.code, observed)
  const total = regions.reduce((sum, item) => sum + item.count, 0)
  useEffect(() => {
    // Native history keeps navigation instant. Direct requests still receive
    // these same canonical/locale metadata from generateMetadata on the server.
    const browserTitle = `${title} | ${locale === 'ko' ? '급똥' : 'Geupddong'}`
    document.querySelector('title')?.replaceChildren(document.createTextNode(browserTitle))
    document.querySelector('meta[name="description"]')?.setAttribute('content', description)
    document.querySelector('link[rel="canonical"]')?.setAttribute('href', pageUrl)
    for (const language of SUPPORTED_LOCALES) {
      const href = SITE_ORIGIN + localizedPublicPath(localizedRegionPath(language, province?.code, district?.code), language)
      document.querySelector(`link[hreflang="${language}"]`)?.setAttribute('href', encodeURI(href))
    }
    for (const [key, value] of [['og:title', browserTitle], ['og:description', description], ['og:url', pageUrl]])
      document.querySelector(`meta[property="${key}"]`)?.setAttribute('content', value)
    for (const [key, value] of [['twitter:title', browserTitle], ['twitter:description', description]])
      document.querySelector(`meta[name="${key}"]`)?.setAttribute('content', value)
  }, [title, description, pageUrl, locale, province?.code, district?.code])
  const sourceNote = <details className="region-source"><summary>{r.source}<span aria-hidden="true">ⓘ</span></summary><p><a href="https://github.com/DevMinGeonPark/mapcn-kr">SGIS · 행정안전부 / vuski/admdongkor / mapcn-kr</a> (CC BY 4.0).<br />{new Date(regionSnapshot.generatedAt).toLocaleDateString(locale, { timeZone: 'Asia/Seoul' })} · {regionSnapshot.unassigned.toLocaleString(locale)} {r.outsideBoundary}.</p></details>
  return <>
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(structured) }} />
    <main onClickCapture={navigate} className={`region-main${!province ? ' is-national' : ''}`}>
      <div className="region-tools">
        <nav className="region-breadcrumbs" aria-label="Breadcrumb">{breadcrumbs.map((item, index) => <span key={item.path}>{index > 0 && <span aria-hidden="true"> / </span>}{index === breadcrumbs.length - 1 ? <span aria-current="page">{item.name}</span> : <Link href={item.path} prefetch={false}>{item.name}</Link>}</span>)}</nav>
        <RegionLink key={pageUrl} url={pageUrl} locale={locale} />
      </div>
      <div className="region-hero">
        <div className="region-hero-copy"><span className="region-eyebrow">{r.explore}</span>
          <div className="region-hero-heading"><h1>{title}</h1>
            {district ? <Suspense key={target.href} fallback={null}>
              <DistrictCount locale={locale} directory={initialDirectory} liveCount={active.count} />
            </Suspense> : <span className="region-hero-count">{r.totalCount.replace('{count}', total.toLocaleString(locale))}</span>}
          </div>
          <p>{r.intro}</p>
        </div>
        {!district && <RegionPicker key={province?.code ?? "national"} title={r.allRegions} label={province ? r.chooseDistrict : r.chooseProvince} countLabel={r.toilets} closeLabel={r.closeSelection}
          areas={regions.map(region => ({ code: region.code, name: regionName(region, locale), count: region.count.toLocaleString(locale), href: localized(localizedRegionPath(locale, province?.code ?? region.code, province ? region.code : undefined)),
            outlineHref: province ? outlineAssets[region.code as keyof typeof outlineAssets] : undefined }))} />}
        <p className="region-mobile-hint">{district ? r.mobileMarkerHint : r.mobileExploreHint}</p>
      </div>
      {district && province ? <section className="region-district-layout" aria-label={title}>
        <div className="region-district-map-card"><div className="region-card-heading"><span className="region-eyebrow">{r.locationMap}</span><h2>{areaName}</h2></div>
          <DistrictMapData key={`${locale}:${district.code}`} district={district} locale={locale}
            directory={initialDirectory} onMarkerCount={onMarkerCount} />
          {boundaryDistrictCodes.includes(district.code) && <Suspense key={`boundary:${locale}:${district.code}`} fallback={null}>
            <BoundaryDirectory code={district.code} locale={locale}
              directory={active.firstVisit && isInitialDistrict ? boundaryDirectory : undefined} />
          </Suspense>}
          {sourceNote}</div>
      </section> : <section className="region-discovery-layout"><div className="region-atlas-card"><RegionAtlas locale={locale} provinceCode={province?.code} regions={regions} />{sourceNote}</div></section>}
      {(!province || (province.code === '11' && (!district || district.code === '11215'))) && <SeoulLocationCredit locale={locale} />}
    </main></>
}
