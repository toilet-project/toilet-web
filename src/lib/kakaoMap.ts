import { kakaoJavascriptKey } from '../config/kakao'
import { kakaoSdkUrl } from './kakaoSdkUrl'
import { getDisplayAddress } from './address'
import type { PlaceSearchResult } from './placeSearchTypes'
import { loadMapSdkScript } from './mapSdkScript'

type KakaoAddress = {
  address_name: string
  road_address?: { address_name: string } | null
  address?: { address_name: string } | null
  x: string
  y: string
}

export type KakaoOverlay = { setMap(map: KakaoMapInstance | null): void }
export type KakaoMapInstance = {
  getBounds(): { getSouthWest(): { getLat(): number; getLng(): number }; getNorthEast(): { getLat(): number; getLng(): number } }
  getCenter(): { getLat(): number; getLng(): number }
  setCenter(position: unknown): void
  getLevel(): number
  getProjection(): { pointFromCoords(position: unknown): { x: number; y: number } }
  setLevel(level: number, options?: { anchor?: unknown }): void
  panTo(position: unknown): void
  setDraggable(draggable: boolean): void
  setZoomable(zoomable: boolean): void
  relayout(): void
}

declare global {
  interface Window {
    kakao: { maps: {
      load(callback: () => void): void
      Map: new (container: HTMLElement, options: { center: unknown; level: number }) => KakaoMapInstance
      LatLng: new (latitude: number, longitude: number) => unknown
      CustomOverlay: new (options: { position: unknown; content: HTMLElement; yAnchor: number; zIndex: number; clickable?: boolean }) => KakaoOverlay
      event: {
        preventMap(): void
        addListener(map: KakaoMapInstance, event: 'idle' | 'dragstart' | 'zoom_changed' | 'click', callback: (event?: { latLng: { getLat(): number; getLng(): number } }) => void): void
        removeListener?(map: KakaoMapInstance, event: 'idle' | 'dragstart' | 'zoom_changed' | 'click', callback: (event?: { latLng: { getLat(): number; getLng(): number } }) => void): void
      }
      services: {
        Places: new () => { keywordSearch(keyword: string, callback: (results: Array<{ id: string; place_name: string; address_name: string; road_address_name: string; x: string; y: string }>, status: string) => void): void }
        Geocoder: new () => {
          coord2Address(longitude: number, latitude: number, callback: (results: Array<{ road_address?: { address_name: string }; address?: { address_name: string } }>, status: string) => void): void
          addressSearch(query: string, callback: (results: KakaoAddress[], status: string) => void): void
        }
        Status: { OK: string; ZERO_RESULT: string }
      }
    } }
  }
}

let kakaoSdkPromise: Promise<void> | undefined

export function loadKakaoSdk() {
  if (kakaoSdkPromise) return kakaoSdkPromise
  if (window.kakao?.maps?.Map) return Promise.resolve()
  kakaoSdkPromise = loadMapSdkScript({
    provider: 'kakao',
    src: kakaoSdkUrl(kakaoJavascriptKey),
    ready: () => Boolean(window.kakao?.maps?.Map),
    initialize: () => new Promise<void>(resolve => window.kakao.maps.load(resolve)),
    errorMessage: '카카오맵 SDK를 불러오지 못했습니다.',
  }).catch(error => {
    kakaoSdkPromise = undefined
    throw error
  })
  return kakaoSdkPromise
}

export async function createKakaoMap(container: HTMLElement, center: { latitude: number; longitude: number }, level = 6, signal?: AbortSignal) {
  await loadKakaoSdk()
  signal?.throwIfAborted()
  return new window.kakao.maps.Map(container, { center: new window.kakao.maps.LatLng(center.latitude, center.longitude), level })
}

function searchRoadAddress(query: string): Promise<PlaceSearchResult[]> {
  const { Geocoder, Status } = window.kakao.maps.services
  return new Promise((resolve, reject) => {
    new Geocoder().addressSearch(query, (results, status) => {
      if (status === Status.ZERO_RESULT) return resolve([])
      if (status !== Status.OK) return reject(new Error('주소 검색에 실패했습니다.'))
      resolve(results.flatMap((result, index) => {
        const latitude = Number(result.y), longitude = Number(result.x)
        const name = getDisplayAddress(result.road_address?.address_name, result.address_name)
        if (!name || !(latitude >= 32 && latitude <= 40 && longitude >= 124 && longitude <= 132)) return []
        return [{
          id: 'address-' + index, name, category: '주소', latitude, longitude,
          address: getDisplayAddress(result.address?.address_name, name),
        }]
      }))
    })
  })
}

export async function searchKakaoPlaces(keyword: string, signal?: AbortSignal, includeAddresses = false): Promise<PlaceSearchResult[]> {
  await loadKakaoSdk()
  signal?.throwIfAborted()

  // Only the manual location picker opts in. Ordinary place names need one keyword search.
  const roadNumber = /([로길])\s*(\d+(?:-\d+)?)$/
  if (includeAddresses && roadNumber.test(keyword)) {
    const addresses = await searchRoadAddress(keyword.replace(roadNumber, '$1 $2'))
    signal?.throwIfAborted()
    if (addresses.length) return addresses
  }

  return new Promise((resolve, reject) => {
    const places = new window.kakao.maps.services.Places()
    places.keywordSearch(keyword, (results, status) => {
      if (status === window.kakao.maps.services.Status.OK) {
        resolve(results.map((place) => ({
          id: place.id,
          name: place.place_name,
          address: getDisplayAddress(place.road_address_name, place.address_name),
          longitude: Number(place.x),
          latitude: Number(place.y),
        })))
        return
      }
      if (status === window.kakao.maps.services.Status.ZERO_RESULT) {
        resolve([])
        return
      }
      reject(new Error('장소 검색에 실패했습니다.'))
    })
  })
}

export async function reverseGeocodeKakaoCoordinates(latitude: number, longitude: number): Promise<string | null> {
  await loadKakaoSdk()

  return new Promise((resolve, reject) => {
    const geocoder = new window.kakao.maps.services.Geocoder()
    geocoder.coord2Address(longitude, latitude, (results, status) => {
      if (status === window.kakao.maps.services.Status.OK) {
        const result = results[0]
        resolve(getDisplayAddress(result?.road_address?.address_name, result?.address?.address_name) || null)
        return
      }
      if (status === window.kakao.maps.services.Status.ZERO_RESULT) {
        resolve(null)
        return
      }
      reject(new Error('좌표의 주소를 찾지 못했습니다.'))
    })
  })
}
