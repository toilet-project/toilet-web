import type { Locale } from '../i18n/locale'
import { localizeToiletMapItem } from '../i18n/toiletTranslations.ts'
import { calculateDistanceInMeters } from './mapListOrder.ts'
import { createCompactViewportClient, fetchMapViewport, HOME_NEARBY_SPAN } from './mapViewport.ts'
import { groupToiletsByCoordinate, representativeToilet } from './toiletGrouping.ts'

type Coordinates = { latitude: number; longitude: number }
type NearbyToilet = { id: number; name: string; distance: number }
const LIMIT = 3
const TIMEOUT_MS = 5_000
const REUSE_MS = 15_000
type ViewportClient = ReturnType<typeof createCompactViewportClient>

// Keep just one released public viewport client in this document. Its point
// and group expiries are absolute. Never retain the position or ranked rows.
let recent: { client: ViewportClient; now: () => number; timer: ReturnType<typeof setTimeout> } | undefined

export function clearRecentNearest() {
  if (!recent) return
  clearTimeout(recent.timer)
  recent.client.clear()
  recent = undefined
}

function acquireViewport(now: () => number) {
  if (recent && recent.now === now) {
    const { client, timer } = recent
    recent = undefined
    clearTimeout(timer)
    return client
  }
  return createCompactViewportClient({ now })
}

export function createNearestLookup({ now = Date.now } = {}) {
  let active: { client: ViewportClient; lifetime: AbortController } | undefined
  function detach() {
    const previous = active
    active = undefined
    previous?.lifetime.abort()
    return previous?.client
  }

  return {
    find(coords: Coordinates, locale: Locale, signal: AbortSignal) {
      active ??= { client: acquireViewport(now), lifetime: new AbortController() }
      const { client, lifetime } = active
      return findNearestToilets(coords, locale, AbortSignal.any([signal, lifetime.signal]), client.fetch)
    },
    release() {
      const client = detach()
      if (!client) return
      clearRecentNearest()
      recent = { client, now, timer: setTimeout(clearRecentNearest, REUSE_MS) }
    },
    clear() {
      detach()?.clear()
      clearRecentNearest()
    },
  }
}

export async function findNearestToilets(coords: Coordinates, locale: Locale, signal: AbortSignal,
  fetchViewport = fetchMapViewport): Promise<NearbyToilet[]> {
  signal.throwIfAborted()
  const { latitude, longitude } = coords
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)
    || latitude < 32 || latitude > 40 || longitude < 124 || longitude > 132) {
    return []
  }

  const lat = Math.round(latitude * 100) / 100
  const lng = Math.round(longitude * 100) / 100
  const active = AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)])

  async function search(span: number, radius: number, request: AbortSignal) {
    // A public box can include likely names. Only the device knows the precise
    // location, so rank every point even when all needed names came inline.
    const view = await fetchViewport({
      southLat: Math.max(32, lat - span), northLat: Math.min(40, lat + span),
      westLng: Math.max(124, lng - span), eastLng: Math.min(132, lng + span),
      zoom: 6, includeList: false, firstPage: 'nearby',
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

  // The first box covers 1 km even after rounding. If fewer than three places
  // fit, reuse its safely covered fringe before paying for another viewport.
  // At 32–40° N a degree spans at least 85 km east/west and 111 km north/south.
  const covered = Math.min((HOME_NEARBY_SPAN - Math.abs(lng - longitude)) * 85_000,
    (HOME_NEARBY_SPAN - Math.abs(lat - latitude)) * 111_000)
  let area = await search(HOME_NEARBY_SPAN, covered, active)
  if (area.selected.length < LIMIT) {
    if (!area.selected.length) area = await search(0.07, 5_000, active)
    else {
      // A slow or unavailable outer area must not cost us the nearby results.
      const extra = AbortSignal.any([active, AbortSignal.timeout(750)])
      try { area = await search(0.07, 5_000, extra) }
      catch { active.throwIfAborted() }
    }
  }

  const { view, selected } = area
  active.throwIfAborted()
  if (!selected.length) return []

  const rows = view.loadGroups
    ? await view.loadGroups(selected.map(item => item.group), active)
    : view.toilets
  active.throwIfAborted()
  const groups = groupToiletsByCoordinate(rows.map(row => localizeToiletMapItem(row, locale)), locale)
  const names = new Map(groups.map(group => {
    const item = representativeToilet(group)
    return [item.id, group.displayGroupName?.trim() || item.name.trim()]
  }))

  // Group names can arrive in a different order from their coordinates.
  return selected.flatMap(({ id, distance }) => {
    const name = names.get(id)
    return name ? [{ id, name, distance }] : []
  })
}
