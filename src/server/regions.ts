import 'server-only'
import { unstable_cache } from 'next/cache'
import boundaries from '../../data/regions/boundary-assets.json' with { type: 'json' }
import type { ToiletMapItemResponse } from '../api/toilets'
import preciseSource from '../../data/regions/sgg-precise.json' with { type: 'json' }
import { allDistricts, getDistrict, regionBounds, regionContains, type Region, type RegionGeometry } from '../lib/regions'
import type { RegionBounds } from './cacheRevalidation'
import { districtMarkerRows, getRegionMarkerBucket, readRegionMarkersOrFallback, RegionMarkerOriginError, type RegionMarkerRead } from './regionMarkerCache'

const API_ORIGIN = process.env.TOILET_API_ORIGIN ?? 'https://api.geupddong.com'
const preciseGeometry = new Map(preciseSource.features.map(feature => [feature.properties.sgg, feature.geometry]))
let preciseDistricts: { region: Region; bounds: RegionBounds }[] | undefined

/** Conservative envelope matching uses the same precise boundaries as district map clipping. */
export function districtCodesOverlappingBounds(bounds: RegionBounds): string[] {
  // Only invalidation needs the nationwide index. A normal district cache hit
  // should not calculate all 256 precise envelopes before reading its data.
  preciseDistricts ??= allDistricts().flatMap(district => {
    const region = getPreciseDistrict(district.provinceCode, district.code)
    return region ? [{ region, bounds: regionBounds(region) }] : []
  })
  const point = bounds.west === bounds.east && bounds.south === bounds.north
  return preciseDistricts.filter(({ region, bounds: district }) => point
    ? regionContains(region, bounds.west, bounds.south)
    : district.west <= bounds.east && district.east >= bounds.west
      && district.south <= bounds.north && district.north >= bounds.south).map(({ region }) => region.code)
}

export function getPreciseDistrict(provinceCode: string, districtCode: string): Region | null {
  const district = getDistrict(provinceCode, districtCode)
  if (!district) return null
  const geometry = preciseGeometry.get(districtCode)
  if (!geometry) throw new Error(`Missing precise boundary for ${districtCode}`)
  return { ...district, geometry: geometry as RegionGeometry }
}

/** Keep only public marker fields in the deployment-independent district cache. */
export function sanitizeDistrictMarkers(value: unknown, region: Region): ToiletMapItemResponse[] {
  return districtMarkerRows(value, region).map(raw => {
    const translations: NonNullable<ToiletMapItemResponse['translations']> = {}
    if (raw.translations && typeof raw.translations === 'object' && !Array.isArray(raw.translations)) {
      for (const [locale, text] of Object.entries(raw.translations)) {
        if (/^[a-z]{2,3}(?:-[a-zA-Z]{2})?$/.test(locale) && text && typeof text.name === 'string' && text.name.trim())
          translations[locale] = { name: text.name.trim(), roadAddress: null, jibunAddress: null }
      }
    }
    const groupNames: Record<string, string> = {}
    if (raw.displayGroupTranslations && typeof raw.displayGroupTranslations === 'object'
      && !Array.isArray(raw.displayGroupTranslations)) {
      for (const [locale, name] of Object.entries(raw.displayGroupTranslations))
        if (/^[a-z]{2,3}(?:-[a-zA-Z]{2})?$/.test(locale) && typeof name === 'string' && name.trim())
          groupNames[locale] = name.trim()
    }
    return { id: raw.id, name: raw.name, latitude: raw.latitude, longitude: raw.longitude,
      toiletType: typeof raw.toiletType === 'string' ? raw.toiletType : undefined,
      displayGroupId: Number.isSafeInteger(raw.displayGroupId) ? raw.displayGroupId : null,
      displayGroupName: typeof raw.displayGroupName === 'string' ? raw.displayGroupName : null,
      translations: Object.keys(translations).length ? translations : undefined,
      displayGroupTranslations: Object.keys(groupNames).length ? groupNames : undefined }
  })
}

/** Use the public map API once per cache generation, then clip to the precise district boundary. */
export async function getDistrictToiletsWithSource(provinceCode: string, districtCode: string): Promise<RegionMarkerRead> {
  const region = getPreciseDistrict(provinceCode, districtCode)
  if (!region) return { toilets: [], source: 'hit' }
  const url = `${API_ORIGIN}/api/v1/toilets?${districtQuery(region)}`
  const fetchOrigin = async () => {
    try {
      const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(20_000) })
      if (response.status !== 200) throw new Error(`Region toilets: HTTP ${response.status}`)
      return sanitizeDistrictMarkers(await response.json(), region)
    } catch (error) { throw new RegionMarkerOriginError('Region origin unavailable', { cause: error }) }
  }
  // Next can return stale data during revalidation. Use its tagged cache only
  // as a fallback, never as the source for another 30–36 days of R2 freshness.
  const boundary = boundaries[districtCode as keyof typeof boundaries]
  const fetchFallback = unstable_cache(fetchOrigin, ['district-markers-v1', url, districtCode, boundary.href], {
    revalidate: 2_592_000, tags: ['region-markers', `region-markers:${districtCode}`],
  })
  let bucket = null
  if (process.env.REGION_MARKER_CACHE_ENABLED === 'true') {
    try { bucket = await getRegionMarkerBucket() }
    catch { return { toilets: await fetchFallback(), source: 'fallback' } }
  }
  if (bucket) return readRegionMarkersOrFallback({ bucket, districtCode, fetchOrigin }, fetchFallback)
  return { toilets: await fetchFallback(), source: 'miss' }
}

function districtQuery(region: Region) {
  const { south, north, west, east } = regionBounds(region)
  return new URLSearchParams({ southLat: String(south), northLat: String(north),
    westLng: String(west), eastLng: String(east), zoom: '8' })
}

/** Bounded, read-only before/after comparison; never primes the user-facing R2 cache. */
export async function getCurrentDistrictToiletsForIndexNow(provinceCode: string, districtCode: string) {
  const region = getPreciseDistrict(provinceCode, districtCode)
  if (!region) throw new Error('Unknown IndexNow district')
  const response = await fetch(`${API_ORIGIN}/api/v1/toilets?${districtQuery(region)}`, {
    cache: 'no-store', signal: AbortSignal.timeout(5_000),
  })
  if (!response.ok) throw new Error(`IndexNow district lookup failed (${response.status})`)
  return sanitizeDistrictMarkers(await response.json(), region)
}

export async function getDistrictToilets(provinceCode: string, districtCode: string): Promise<ToiletMapItemResponse[]> {
  return (await getDistrictToiletsWithSource(provinceCode, districtCode)).toilets
}
