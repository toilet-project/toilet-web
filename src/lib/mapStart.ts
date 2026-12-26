import { isSouthKoreanCoordinate } from './koreaBoundary.ts'
import { SEOUL_STATION } from './mapListOrder.ts'

export type MapCoordinates = { latitude: number; longitude: number }

export { SEOUL_STATION }

export function isKoreanMapLocation(point: MapCoordinates | null | undefined): point is MapCoordinates {
  return Boolean(point && isSouthKoreanCoordinate(point.longitude, point.latitude))
}

export function initialMapLocation(point: MapCoordinates | null | undefined) {
  return isKoreanMapLocation(point)
    ? { center: point, usedFallback: false }
    : { center: SEOUL_STATION, usedFallback: true }
}
