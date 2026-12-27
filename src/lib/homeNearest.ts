import type { Locale } from '../i18n/locale'
import { localizeToiletMapItem } from '../i18n/toiletTranslations.ts'
import { calculateDistanceInMeters } from './mapListOrder.ts'
import { fetchMapViewport } from './mapViewport.ts'

type Coordinates = { latitude: number; longitude: number }
type NearestToilet = Coordinates & { id: number; name: string; distance: number; address?: string }

// At 32–40° N, one degree of longitude spans at least 85 km. Even after
// rounding by up to 0.005°, each box contains its full search radius.
// Only expand a sparse area, and never advertise a corner point as nearest.
const searches = [
  { radius: 1_000, span: 0.02 },
  { radius: 5_000, span: 0.07 },
]

export async function findNearestToilet(coords: Coordinates, locale: Locale, signal: AbortSignal): Promise<NearestToilet | null> {
  signal.throwIfAborted()
  const { latitude, longitude } = coords
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
    || latitude < 32 || latitude > 40 || longitude < 124 || longitude > 132) return null

  const lat = Math.round(latitude * 100) / 100
  const lng = Math.round(longitude * 100) / 100
  const active = AbortSignal.any([signal, AbortSignal.timeout(5_000)])
  for (const { radius, span } of searches) {
    // Keep precise coordinates on the device. The viewport service handles
    // expired preview connections. Don't retry this optional card via a GET.
    const view = await fetchMapViewport({
      southLat: Math.max(32, lat - span), northLat: Math.min(40, lat + span),
      westLng: Math.max(124, lng - span), eastLng: Math.min(132, lng + span),
      zoom: 6, includeList: false,
    }, active, async () => { throw new Error('Nearby map unavailable') })
    active.throwIfAborted()

    // Public points are ordered by ID, giving stable ties at shared locations.
    let nearest: typeof view.toilets[number] | undefined
    let distance = Infinity
    for (const point of view.toilets) {
      const meters = calculateDistanceInMeters(coords, point)
      if (meters <= radius && meters < distance) {
        nearest = point
        distance = meters
      }
    }
    if (!nearest) continue
    const { id, latitude, longitude } = nearest
    if (view.loadGroups) {
      const group = view.compactGroups?.find(item => item.latitude === latitude && item.longitude === longitude)
      if (!group) return null
      const rows = await view.loadGroups([group], active)
      active.throwIfAborted()
      nearest = rows.find(row => row.id === id)
    }
    if (!nearest) return null
    const name = localizeToiletMapItem(nearest, locale).name.trim()
    return name ? { id, name, latitude, longitude, distance } : null
  }
  return null
}
