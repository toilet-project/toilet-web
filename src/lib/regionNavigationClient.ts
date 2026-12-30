import type { RegionMarkerItem } from './regionDisplayItems'
import type { Locale } from '../i18n/locale'
import type { RegionGeometry } from './regions'
import { regionNavigationTarget } from './regionNavigation.ts'
import boundaries from '../../data/regions/boundary-assets.json' with { type: 'json' }
import atlases from '../../data/regions/atlas-assets.json' with { type: 'json' }

const shapes = new Map<string, Promise<RegionGeometry>>()
const pending = new Map<string, { at: number; promise: Promise<RegionMarkerItem[]> }>()
const images = new Map<string, HTMLImageElement>()

export function loadDistrictBoundary(code: string) {
  let promise = shapes.get(code)
  if (!promise) {
    const asset = boundaries[code as keyof typeof boundaries]
    if (!asset) return Promise.reject(new Error('Unknown district'))
    promise = fetch(asset.href, { signal: AbortSignal.timeout(10_000) }).then(async response => {
      if (!response.ok) throw new Error('Boundary unavailable')
      return await response.json() as RegionGeometry
    }).catch(error => { shapes.delete(code); throw error })
    shapes.set(code, promise)
  }
  return promise
}

async function fetchDistrictMarkers(code: string, locale: Locale) {
  const url = `/api/public/region-markers/${code}?locale=${locale}`
  const signal = AbortSignal.timeout(25_000)
  // During a rollout an older Worker can still serve name-only markers.
  // Retry that format once, without extending the overall timeout or guessing a slug.
  for (const endpoint of [url, url + '&directory=2']) {
    const response = await fetch(endpoint, { cache: 'no-store', signal })
    if (!response.ok) throw new Error('District markers unavailable')
    const { toilets } = await response.json() as { toilets: RegionMarkerItem[] }
    if (!Array.isArray(toilets) || toilets.some(row => !row?.canonicalName ||
      (row.detailLocale !== undefined && row.detailLocale !== locale && row.detailLocale !== 'ko')))
      throw new Error('Invalid district markers')
    if (toilets.every(row => row.detailLocale !== undefined)) return toilets
  }
  throw new Error('Outdated district markers')
}

export function loadDistrictMarkers(code: string, locale: Locale) {
  const key = `${code}:${locale}`, existing = pending.get(key)
  // Reuse only a short intent prefetch; revisiting must check the R2 revision.
  if (existing && Date.now() - existing.at < 3000) return existing.promise
  const promise = fetchDistrictMarkers(code, locale).catch(error => { pending.delete(key); throw error })
  pending.set(key, { at: Date.now(), promise })
  if (pending.size > 8) pending.delete(pending.keys().next().value!)
  return promise
}

export function preloadRegion(href: string) {
  const target = regionNavigationTarget(href)
  if (!target || typeof window === 'undefined') return
  const { province, district, locale } = target
  // Prepare while choosing a province too, so a quick province → district tap
  // does not wait for configuration and the external SDK in series.
  void import('./mapProvider').then(module => module.prepareNaverMap(locale)).catch(() => {})
  if (district) {
    void loadDistrictBoundary(district.code).catch(() => {})
    void loadDistrictMarkers(district.code, locale).catch(() => {})
  } else {
    const src = province ? atlases.provinces[province.code as keyof typeof atlases.provinces] : atlases.national
    if (!images.has(src)) { const image = new Image(); images.set(src, image); image.src = src }
  }
}
