import { addMapEventListener, createMap, createMapCoordinate, createMapOverlay, destroyMap, type MapOverlay } from '../lib/mapProvider'
import type { Locale } from '../i18n/locale'

export type Point = { latitude: number; longitude: number }

// Without a fix the national view has no pin and cannot be applied as a location.
const country = { latitude: 35.9, longitude: 127.7 }
const streetLevel = 4

export async function openPlaceMap(container: HTMLElement, initial: Point | null, locale: Locale,
  pinClass: string, onPick: (point: Point) => void, signal: AbortSignal) {
  const map = await createMap(container, initial ?? country, initial ? streetLevel : 13, locale, signal, 'kakao')
  if (signal.aborted) {
    destroyMap(map)
    signal.throwIfAborted()
  }
  let pin: MapOverlay | undefined
  const marker = document.createElement('span')
  marker.className = pinClass
  marker.setAttribute('aria-hidden', 'true')

  function place(point: Point, fromSearch: boolean) {
    const position = createMapCoordinate(map, point.latitude, point.longitude)
    pin?.setMap(null)
    if (fromSearch) map.setLevel(streetLevel)
    else if (map.getLevel() > 6) map.setLevel(6)
    map.setCenter(position)
    pin = createMapOverlay(map, { position, content: marker, yAnchor: 1, zIndex: 1 })
    pin.setMap(map)
  }
  const removeClick = addMapEventListener(map, 'click', event => {
    if (!event?.latLng || signal.aborted) return
    onPick({ latitude: event.latLng.getLat(), longitude: event.latLng.getLng() })
  })
  const resize = new ResizeObserver(() => {
    if (signal.aborted) return
    const center = map.getCenter()
    map.relayout()
    map.setCenter(center)
  })
  resize.observe(container)
  signal.addEventListener('abort', () => {
    resize.disconnect()
    removeClick()
    pin?.setMap(null)
    destroyMap(map)
    container.replaceChildren()
  }, { once: true })
  if (initial) place(initial, false)
  return {
    place,
    zoom(delta: number) { map.setLevel(Math.min(14, Math.max(1, map.getLevel() + delta))) },
  }
}
