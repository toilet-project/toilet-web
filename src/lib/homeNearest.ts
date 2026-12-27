import type { Locale } from '../i18n/locale'
import { localizeToiletMapItem } from '../i18n/toiletTranslations.ts'
import { placesPerPage } from './homeRankings.ts'
import { calculateDistanceInMeters } from './mapListOrder.ts'
import { fetchMapViewport } from './mapViewport.ts'
import { groupToiletsByCoordinate, representativeToilet } from './toiletGrouping.ts'

type Coordinates = { latitude: number; longitude: number }
type NearbyToilet = { id: number; name: string; distance: number }
export type NearbyPlaces = { count: number; page: (index: number, signal: AbortSignal) => Promise<NearbyToilet[]> }
const LIMIT = placesPerPage * 2
const TIMEOUT_MS = 5_000

export async function findNearestToilets(coords: Coordinates, locale: Locale, signal: AbortSignal): Promise<NearbyPlaces> {
  signal.throwIfAborted()
  const { latitude, longitude } = coords
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
    || latitude < 32 || latitude > 40 || longitude < 124 || longitude > 132) {
    return {
      count: 0,
      async page(_, request) {
        signal.throwIfAborted()
        request.throwIfAborted()
        return []
      },
    }
  }

  const lat = Math.round(latitude * 100) / 100
  const lng = Math.round(longitude * 100) / 100
  const active = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)])

  async function search(span: number, radius: number, request: AbortSignal) {
    // Keep precise coordinates on the device. The viewport service handles
    // expired preview connections. Don't retry this optional card via a GET.
    const view = await fetchMapViewport({
      southLat: Math.max(32, lat - span), northLat: Math.min(40, lat + span),
      westLng: Math.max(124, lng - span), eastLng: Math.min(132, lng + span),
      zoom: 6, includeList: false,
    }, request, async () => { throw new Error('Nearby map unavailable') })
    request.throwIfAborted()

    // Count locations, not individual facilities sharing one map marker.
    const groups = view.compactGroups ?? groupToiletsByCoordinate(view.toilets)
    const selected = groups.map(group => ({
      group, id: representativeToilet(group).id, distance: calculateDistanceInMeters(coords, group),
    })).filter(item => item.distance <= radius)
      .sort((a, b) => a.distance - b.distance || a.id - b.id).slice(0, LIMIT)
    return { view, selected }
  }

  // The first box covers 1 km even after rounding. If fewer than ten places
  // fit, reuse its safely covered fringe before paying for another viewport.
  // At 32–40° N a degree spans at least 85 km east/west and 111 km north/south.
  const covered = Math.min((0.02 - Math.abs(lng - longitude)) * 85_000,
    (0.02 - Math.abs(lat - latitude)) * 111_000)
  let area = await search(0.02, covered, active)
  if (area.selected.length < LIMIT) {
    if (!area.selected.length) area = await search(0.07, 5_000, active)
    else {
      // A slow or unavailable outer area must not cost us the nearby results.
      const extra = AbortSignal.any([active, AbortSignal.timeout(750)])
      try { area = await search(0.07, 5_000, extra) }
      catch { active.throwIfAborted() }
    }
  }

  // Keep the original distance order. A page change only requests names for
  // those coordinates and never repeats the location or viewport lookup.
  const { view, selected } = area
  const pages = new Map<number, NearbyToilet[]>()
  async function page(index: number, request: AbortSignal): Promise<NearbyToilet[]> {
    signal.throwIfAborted()
    request.throwIfAborted()
    const start = index * placesPerPage
    if (!Number.isInteger(index) || index < 0 || start >= selected.length) return []
    const cached = pages.get(index)
    if (cached) return cached

    const batch = selected.slice(start, start + placesPerPage)
    // The initial deadline also covers the first names. Later clicks receive
    // a fresh budget, still cancelled when the location is no longer active.
    const loading = index === 0 ? active : AbortSignal.any([signal, request, AbortSignal.timeout(TIMEOUT_MS)])
    const rows = view.loadGroups
      ? await view.loadGroups(batch.map(item => item.group), loading)
      : view.toilets
    loading.throwIfAborted()
    const groups = groupToiletsByCoordinate(rows.map(row => localizeToiletMapItem(row, locale)), locale)
    const names = new Map(groups.map(group => {
      const item = representativeToilet(group)
      return [item.id, group.displayGroupName?.trim() || item.name.trim()]
    }))
    const items = batch.flatMap(({ id, distance }) => {
      const name = names.get(id)
      return name ? [{ id, name, distance }] : []
    })
    pages.set(index, items)
    return items
  }

  const first = await page(0, active)
  active.throwIfAborted()
  return { count: selected.length <= placesPerPage ? first.length : selected.length, page }
}
