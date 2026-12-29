import type { MapPoint } from './toiletGrouping'
import type { MapViewport } from './mapViewport'

// An overlay outlives individual viewport responses. Clicks must always read
// the newest group membership and loader, even if its appearance is identical.
export type MarkerBinding = { point: MapPoint; loadGroups?: MapViewport['loadGroups'] }
type MarkerEntry<T> = { binding: MarkerBinding; overlay: T }

export function createMapMarkerLayer<T>(detach: (overlay: T) => void) {
  let entries = new Map<string, MarkerEntry<T>>()
  function clear() {
    for (const { overlay } of entries.values()) detach(overlay)
    entries.clear()
  }
  return {
    clear,
    update(points: MapPoint[], style: string, loadGroups: MarkerBinding['loadGroups'], create: (binding: MarkerBinding) => T) {
      const next = new Map<string, MarkerEntry<T>>()
      const added: T[] = []
      for (const point of points) {
        const kind = point.toilets ? 'group' : point.count > 1 ? 'cluster' : 'pin'
        const key = JSON.stringify([style, kind, point.latitude, point.longitude, point.id, point.count, point.name, point.displayGroupName])
        if (next.has(key)) continue
        const previous = entries.get(key)
        if (previous) {
          previous.binding.point = point
          previous.binding.loadGroups = loadGroups
          next.set(key, previous)
        } else {
          const binding = { point, loadGroups }
          const overlay = create(binding)
          next.set(key, { binding, overlay })
          added.push(overlay)
        }
      }
      for (const [key, entry] of entries) if (!next.has(key)) detach(entry.overlay)
      entries = next
      return added
    },
  }
}
