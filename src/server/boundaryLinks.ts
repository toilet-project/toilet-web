import 'server-only'
import reviews from '../../data/regions/boundary-links.json' with { type: 'json' }
import type { Locale } from '../i18n/locale'
import { regionDirectoryEntries } from '../lib/regionDirectory'
import { regionBounds } from '../lib/regions'
import { reviewedMarkers } from './boundaryLinkReview'

export const boundaryDistrictCodes = Object.keys(reviews)

export async function getBoundaryLinks(code: string, locale: Locale) {
  if (!Object.hasOwn(reviews, code) || process.env.NEXT_PUBLIC_API_BASE_URL?.endsWith('/__review-verification')) return []
  try {
    const [{ getPreciseDistrict, districtCodesOverlappingBounds }, { getToilet }] =
      await Promise.all([import('./regions'), import('./toilets')])
    const district = getPreciseDistrict(code.slice(0, 2), code)
    if (!district) return []
    const { south, north, west, east } = regionBounds(district)
    // Allow for the 100 m review band even where the coastline reaches the edge of the query box.
    // The padding affects only this read. It never changes a map polygon, count or canonical URL.
    const query = new URLSearchParams({ southLat: String(south - 0.002), northLat: String(north + 0.002),
      westLng: String(west - 0.002), eastLng: String(east + 0.002), zoom: '8' })
    const origin = (process.env.TOILET_API_ORIGIN || 'https://api.geupddong.com').replace(/\/$/, '')
    const response = await fetch(origin + '/api/v1/toilets?' + query, {
      cache: 'no-store', signal: AbortSignal.timeout(8_000),
    })
    if (response.status !== 200) return []
    const rows = await reviewedMarkers(await response.json(), reviews[code as keyof typeof reviews],
      ({ latitude, longitude }) => districtCodesOverlappingBounds({
        south: latitude, north: latitude, west: longitude, east: longitude,
      }).length > 0, getToilet)
    return regionDirectoryEntries(rows, locale)
  } catch {
    // Do not render stale links or block the map when the public source is unavailable.
    return []
  }
}
