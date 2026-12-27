import type { PlaceSearchResult } from './placeSearchTypes'

// A selected public place belongs only to the next map visit. Keep the label
// and coordinates out of the URL, telemetry and durable storage.
type Selection = Pick<PlaceSearchResult, 'name' | 'latitude' | 'longitude'>
let pending: { path: string; hash: string; place: Selection; expires: number } | null = null

export function placeSelectionHref(path: string, { name, latitude, longitude }: Selection) {
  const hash = '#place=' + crypto.randomUUID()
  pending = { path, hash, place: { name, latitude, longitude }, expires: Date.now() + 60_000 }
  return path + hash
}

// Reading is side-effect free so a StrictMode render replay sees the same selection.
export function selectedPlace(path: string, hash: string) {
  if (!pending || pending.path !== path || pending.hash !== hash || pending.expires <= Date.now()) return null
  return pending.place
}

export function clearPlaceSelection(hash: string) {
  if (pending?.hash === hash) pending = null
}
