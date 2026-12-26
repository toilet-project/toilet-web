import { isSouthKoreanCoordinate } from './koreaBoundary.ts'
import { SEOUL_STATION } from './mapListOrder.ts'
import type { MapResume } from './appUpdate.ts'
import { mapSearchQuery } from './mapSearchQuery.ts'
import { parseLocalizedPublicPath } from '../i18n/routes.ts'

export type MapCoordinates = { latitude: number; longitude: number }

export { SEOUL_STATION }

export function initialMapSearch(path: string, search: string, saved: MapResume | null) {
  const params = new URLSearchParams(search)
  const requested = params.has('q')
  const nearby = !requested && params.get('nearby') === '1' && params.getAll('nearby').length === 1
    && parseLocalizedPublicPath(path)?.path === '/map'
    && !['tab', 'login', 'consent', 'recovery'].some(key => params.has(key))
  // A new search keeps the camera until the user selects a place or supplies a fresh GPS fix.
  const resume: MapResume | null = (requested || nearby) && saved
    ? { ...saved, source: 'point', reference: saved.center, currentLocation: null }
    : saved
  return { requested, nearby, keyword: mapSearchQuery(params), resume }
}

export function isKoreanMapLocation(point: MapCoordinates | null | undefined): point is MapCoordinates {
  return Boolean(point && isSouthKoreanCoordinate(point.longitude, point.latitude))
}

export function initialMapLocation(point: MapCoordinates | null | undefined) {
  return isKoreanMapLocation(point)
    ? { center: point, usedFallback: false }
    : { center: SEOUL_STATION, usedFallback: true }
}
