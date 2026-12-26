import type { ToiletMapItemResponse } from '../api/toilets'
import type { MapPoint } from './toiletGrouping.ts'
import { createMapRequestPool } from './compactMapRequests.ts'

export type CompactPoint = [id: number, latitude: number, longitude: number]
type Group = { point: CompactPoint; ids: number[]; key: string }
type Summary = { rows: ToiletMapItemResponse[]; expires: number }
type Page = Map<string, Summary>
type Load = (points: CompactPoint[], signal: AbortSignal) => Promise<ToiletMapItemResponse[]>

export const MAX_COMPACT_SUMMARY_ROWS = 1_000
const MAX_GROUPS = 256

function coordinate(latitude: number, longitude: number) { return `${latitude}:${longitude}` }

// A representative alone isn't a group identity. A pan can return new members
// at the same coordinate, or the same ID may have moved since the last view.
export function indexCompactGroups(points: CompactPoint[], mask: number) {
  const index = new Map<string, Group>()
  for (const point of points) {
    const [id, lat, lng] = point
    const key = coordinate(lat, lng)
    const group = index.get(key)
    if (group) group.ids.push(id)
    else index.set(key, { point, ids: [id], key: '' })
  }
  for (const [position, group] of index) group.key = `${mask}:${position}:${group.ids.join(',')}`
  return index
}

export function createCompactSummaries(now: () => number, ttl: number, reusable: boolean) {
  const request = createMapRequestPool<Page>()
  const cache: Page = new Map()
  let count = 0

  function remember(key: string, entry: Summary) {
    if (!reusable || !entry.rows.length || entry.rows.length > MAX_COMPACT_SUMMARY_ROWS || entry.expires <= now()) return
    const previous = cache.get(key)
    if (previous && previous.expires > entry.expires) return
    if (previous) { count -= previous.rows.length; cache.delete(key) }
    cache.set(key, entry)
    count += entry.rows.length
    while (count > MAX_COMPACT_SUMMARY_ROWS || cache.size > MAX_GROUPS) {
      const oldest = cache.keys().next().value!
      count -= cache.get(oldest)!.rows.length
      cache.delete(oldest)
    }
  }

  function seed(points: CompactPoint[], rows: ToiletMapItemResponse[], mask: number, expires: number) {
    // Index only groups present on the first list page. Include every coincident
    // point to prevent an incomplete page from seeding a partial group.
    const positions = new Set(rows.map(item => coordinate(item.latitude, item.longitude)))
    const selected = points.filter(([, lat, lng]) => positions.has(coordinate(lat, lng)))
    collect([...indexCompactGroups(selected, mask).values()], rows, expires)
  }

  function collect(groups: Group[], rows: ToiletMapItemResponse[], expires: number) {
    const byPosition = new Map<string, ToiletMapItemResponse[]>()
    for (const row of rows) {
      if (!row || !Number.isSafeInteger(row.id) || row.id < 1 || typeof row.name !== 'string'
        || !Number.isFinite(row.latitude) || !Number.isFinite(row.longitude)) throw new Error('Invalid map summary')
      const key = coordinate(row.latitude, row.longitude)
      const items = byPosition.get(key)
      if (items) items.push(row)
      else byPosition.set(key, [row])
    }
    const page: Page = new Map()
    for (const { key, point: [id, lat, lng], ids } of groups) {
      const items = byPosition.get(coordinate(lat, lng)) ?? []
      const byId = new Map(items.map(row => [row.id, row]))
      // Never mix newly arrived members into an old map or replace a vanished representative.
      const matching = byId.has(id) ? ids.map(member => byId.get(member)).filter(row => row !== undefined) : []
      const entry = { rows: matching, expires }
      if (matching.length === ids.length && items.length === ids.length) remember(key, entry)
      page.set(key, entry)
    }
    return page
  }

  function reader(index: Map<string, Group>, load: Load, lifetime: AbortSignal) {
    return async (groups: MapPoint[], signal: AbortSignal) => {
      const active = AbortSignal.any([signal, lifetime])
      active.throwIfAborted()
      const requested = new Map<string, Group>()
      for (const group of groups) {
        const item = index.get(coordinate(group.latitude, group.longitude))
        if (!item || item.point[0] !== (group.id ?? group.toilets?.[0]?.id) || requested.has(item.key))
          throw new Error('Invalid map group')
        requested.set(item.key, item)
      }
      const page: Page = new Map()
      for (const key of requested.keys()) {
        const hit = cache.get(key)
        if (hit) page.set(key, hit)
      }
      // Another batch may take long enough for an earlier hit to expire.
      for (let attempt = 0; ; attempt++) {
        const time = now()
        const missing = [...requested.keys()].filter(key => (page.get(key)?.expires ?? -Infinity) <= time)
        if (!missing.length) return structuredClone([...requested.keys()].flatMap(key => page.get(key)!.rows))
        if (attempt === 2) throw new Error('Map summaries expired')
        const pages = await request(missing, active, async (keys, transport) => {
          const pending = keys.map(key => requested.get(key)!)
          const rows = await load(pending.map(group => group.point), transport)
          transport.throwIfAborted()
          lifetime.throwIfAborted()
          return collect(pending, rows, time + ttl)
        })
        active.throwIfAborted()
        for (const loaded of pages) for (const [key, result] of loaded) page.set(key, result)
      }
    }
  }

  return { reader, seed }
}
