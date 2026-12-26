'use client'

import { useLayoutEffect } from 'react'
import { preconnect, preload } from 'react-dom'
import { MapStartup } from './MapStartup'
import { useMapRouteContext } from './mapRouteContext'
import { localizedPublicPath } from '../i18n/routes'
import type { Locale } from '../i18n/locale'
import { kakaoSdkUrl } from '../lib/kakaoSdkUrl'

// The map index needs the startup shell and route registration, without the
// detail card, public reviews or their client dependencies.
export function MapRouteBridge({ locale }: { locale: Locale }) {
  const { mounted, mapFailed, register } = useMapRouteContext()
  const path = localizedPublicPath('/map', locale)!
  useLayoutEffect(() => { register({ path, detail: null }) }, [path, register])
  if (!mounted && !mapFailed) {
    // Start the download during HTML parsing. The SDK loader still owns
    // execution, initialization and retries. No map or location request yet.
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
  return mounted || mapFailed ? null : <MapStartup locale={locale} />
}
