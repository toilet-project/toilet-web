import { preconnect, preload } from 'react-dom'
import type { Locale } from '../i18n/locale'
import { kakaoSdkUrl } from './kakaoSdkUrl'

// Direct map documents and in-app navigation use the same SDK URLs. Execution
// and language selection still belong to the mounted map's SDK loader.
export function preloadMapResources(locale: Locale) {
  try {
    const api = new URL(process.env.NEXT_PUBLIC_API_BASE_URL ?? '')
    if (api.protocol === 'https:') preconnect(api.origin, { crossOrigin: 'anonymous' })
  } catch { /* Local relative API URLs already use the document connection. */ }
  if (locale === 'ko') {
    preconnect('https://dapi.kakao.com')
    preconnect('https://t1.daumcdn.net')
    const key = process.env.NEXT_PUBLIC_KAKAO_JAVASCRIPT_KEY
    if (key) preload(kakaoSdkUrl(key), { as: 'script', fetchPriority: 'high' })
  } else preconnect('https://oapi.map.naver.com')
}

// Both callers use the same dynamic import so the browser shares its chunks.
export function importMapApp() {
  return import('../App')
}

export function startMapNavigation(locale: Locale) {
  preloadMapResources(locale)
  // Never hold up the route. MapShell will retry a failed early download and
  // only mount the app (GPS, viewport and list) after route registration.
  void importMapApp().catch(() => {})
}
