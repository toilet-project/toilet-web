type Coordinates = { latitude: number; longitude: number }

export const MAP_LIST_PAGE_SIZE = 20

// Public default shared by the browser and the first list page, from the
// Korea National Railway station in place-search-seed-20260920.ndjson.
export const SEOUL_STATION = { latitude: 37.557863, longitude: 126.969468 }

export type InitialPageHint = 'seoul-station' | 'viewport-center'

/** No reference coordinates leave the browser. A restored view can be far from its reference. */
export function initialPageHint(point: Coordinates, { southLat, northLat, westLng, eastLng }: {
  southLat: number; northLat: number; westLng: number; eastLng: number
}): InitialPageHint | undefined {
  if (point.latitude === SEOUL_STATION.latitude && point.longitude === SEOUL_STATION.longitude) return 'seoul-station'
  if (Math.abs(point.latitude - (southLat + northLat) / 2) <= (northLat - southLat) * .05
    && Math.abs(point.longitude - (westLng + eastLng) / 2) <= (eastLng - westLng) * .05) return 'viewport-center'
}

export function formatDistance(distanceInMeters: number) {
  if (distanceInMeters < 1_000) return `${Math.round(distanceInMeters / 10) * 10}m`
  return `${(distanceInMeters / 1_000).toFixed(1)}km`
}

export function calculateDistanceInMeters(from: Coordinates, to: Coordinates): number {
  const earthRadiusInMeters = 6_371_000
  const toRadians = (degree: number) => degree * (Math.PI / 180)
  const latitudeDelta = toRadians(to.latitude - from.latitude)
  const longitudeDelta = toRadians(to.longitude - from.longitude)
  const latitudeFrom = toRadians(from.latitude)
  const latitudeTo = toRadians(to.latitude)
  const haversine = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(latitudeFrom) * Math.cos(latitudeTo) * Math.sin(longitudeDelta / 2) ** 2

  return 2 * earthRadiusInMeters * Math.atan2(Math.sqrt(haversine), Math.sqrt(1 - haversine))
}

// Calculate each distance once for both sorting and display; preserve stable ties.
export function orderMapListByDistance<T extends Coordinates>(groups: readonly T[], reference: Coordinates | null) {
  const entries = groups.map(group => ({ group,
    distanceInMeters: reference ? calculateDistanceInMeters(reference, group) : null }))
  return reference ? entries.sort((left, right) => left.distanceInMeters! - right.distanceInMeters!) : entries
}
