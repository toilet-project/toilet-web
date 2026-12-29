type Bounds = { southLat: number; northLat: number; westLng: number; eastLng: number; zoom: number }
export type MapListWindow = Bounds & { key: number; filterFlags?: number; personal: boolean }

// Frame callbacks run before paint. Allow the SDK's newly attached overlays
// one frame on screen before starting list work for this viewport.
export function afterMarkerPaint(run: () => void) {
  let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(run) })
  return () => cancelAnimationFrame(frame)
}

// Anchor the scroll window to its original view. Small adjustments may keep
// matching rows, but a series of pans must eventually start at the first page.
export function nextMapListWindow(previous: MapListWindow | undefined,
  { southLat, northLat, westLng, eastLng, zoom, filterFlags, likedIds }: Bounds & { filterFlags?: number; likedIds?: number[] },
  key: number): MapListWindow {
  const latitude = (southLat + northLat) / 2
  const longitude = (westLng + eastLng) / 2
  if (previous && !previous.personal && likedIds === undefined && previous.filterFlags === filterFlags
    && previous.zoom === zoom && previous.southLat <= latitude && latitude <= previous.northLat
    && previous.westLng <= longitude && longitude <= previous.eastLng) return previous
  return { southLat, northLat, westLng, eastLng, zoom, key, filterFlags, personal: likedIds !== undefined }
}
