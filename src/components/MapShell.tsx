'use client'

import { Component, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ErrorInfo, type ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { MapRouteContext, type MapRouteData } from './mapRouteContext'
import { toiletPath } from '../lib/toiletRoute'
import { getReviewTestHash, subscribeReviewTestHash } from '../lib/reviewTestToilet'
import { localeForPath, localizedPublicPath, parseLocalizedPublicPath } from '../i18n/routes'
import { rememberLocale, type Locale } from '../i18n/locale'
import { consumeLanguageLoginReturn } from '../i18n/loginReturn'
import { ENGLISH_UI_ENABLED } from '../i18n/feature'
import { MAP_NAVIGATION_EVENT } from '../lib/navigationCache'
import { loadedNaverMapLanguage, prepareMapSdk } from '../lib/mapProvider'
import { naverMapLanguageForLocale, naverMapLanguageNeedsReload } from '../lib/mapProviderSelection'
import { useLocale } from '../i18n/context'
import { message } from '../i18n/messages'
import { beginMapTiming, markMapTiming } from '../lib/mapTiming'
import { createClientModuleLoader } from '../lib/clientModuleLoader'
import { importMapApp } from '../lib/mapStartup'

markMapTiming('shell-evaluated')

const noServerTestHash = () => ''

// The server always renders the route bridge; this is mounted only after its
// browser registration. Loading explicitly avoids a Suspense retry delaying an
// already downloaded map chunk while keeping the existing startup shell.
const loadMapApp = createClientModuleLoader(() => {
  const done = beginMapTiming('app-import')
  return importMapApp().finally(done)
})
// The document has already requested the map. Start its independent chunks as
// soon as the shell evaluates, before React hydration and route registration.
// Dynamic import stays retryable. A failed chunk cannot hide a server detail.
if (typeof window !== 'undefined' && parseLocalizedPublicPath(window.location.pathname)?.path === '/map') {
  void loadMapApp().catch(() => {})
}

type MapComponent = typeof import('../App').default
type MapProps = Parameters<MapComponent>[0]

function DeferredMapApp(props: MapProps) {
  const [LoadedMap, setLoadedMap] = useState<MapComponent | null>(null)
  const [failure, setFailure] = useState<{ error: unknown } | null>(null)
  useEffect(() => {
    let current = true
    void loadMapApp().then(module => {
      if (current) setLoadedMap(() => module.default)
    }, error => { if (current) setFailure({ error }) })
    return () => { current = false }
  }, [])
  // Keep load failures inside the same visible error boundary as render errors.
  if (failure) throw failure.error
  return LoadedMap ? <LoadedMap {...props} /> : null
}

class MapErrorBoundary extends Component<{ children: ReactNode; onFailure: () => void }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('급똥 화면 렌더링 오류', error, info)
    this.props.onFailure()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

export function MapShell({ children }: { children: ReactNode }) {
  const locale = useLocale()
  const testToiletHash = useSyncExternalStore(subscribeReviewTestHash, getReviewTestHash, noServerTestHash)
  const router = useRouter()
  const routerRef = useRef(router)
  useLayoutEffect(() => { routerRef.current = router }, [router])
  useLayoutEffect(() => {
    // Direct /ja and /zh-* visits must also restore their map language after
    // reading the canonical Korean legal documents.
    const url = new URL(window.location.href)
    const locale = localeForPath(url.pathname)
    if (locale === 'ko' && (url.searchParams.has('login') || url.searchParams.has('recovery'))) return
    try { rememberLocale(window.localStorage, locale) } catch { /* Optional preference. */ }
  }, [])
  useLayoutEffect(() => {
    if (!ENGLISH_UI_ENABLED) return
    const url = new URL(window.location.href)
    try {
      const target = consumeLanguageLoginReturn(window.sessionStorage, url.searchParams.get('login')
        ?? (url.searchParams.get('recovery') === 'required' ? 'recovery' : null))
      if (target && target !== url.pathname) routerRef.current.replace(target + url.search, { scroll: false })
    } catch { /* Normal login completion must remain usable without storage. */ }
  }, [])
  const [route, setRoute] = useState<MapRouteData | null>(null)
  const routeRef = useRef<MapRouteData | null>(null)
  const navigationIntentRef = useRef(0)
  const [appStatus, setAppStatus] = useState<'loading' | 'mounted' | 'failed'>('loading')
  const register = useCallback((next: MapRouteData) => {
    let browserPath = window.location.pathname
    try { browserPath = decodeURI(browserPath).normalize('NFC') } catch { return }
    if (browserPath.replace(/\/$/, '') !== next.path.replace(/\/$/, '')) return
    routeRef.current = next
    markMapTiming('route-registered')
    navigationIntentRef.current++
    // Start network preparation alongside the dynamically imported map UI.
    // Its own initialization reports a failure; an early failure remains retryable.
    const sdkDone = beginMapTiming('sdk-prepare')
    void prepareMapSdk(localeForPath(next.path)).catch(() => {}).finally(sdkDone)
    setRoute(next)
  }, [])
  const onMounted = useCallback(() => setAppStatus('mounted'), [])
  const onFailure = useCallback(() => setAppStatus('failed'), [])
  const navigate = useCallback((id: number | null) => {
    navigationIntentRef.current++
    const path = localizedPublicPath(id === null ? '/map' : toiletPath(id), localeForPath(window.location.pathname))!
    // Also cancels an in-flight detail navigation when the user closes before it resolves.
    routerRef.current.push(path + getReviewTestHash(), { scroll: false })
  }, [])
  const changeLocale = useCallback(async (locale: Locale, id: number | null) => {
    const intent = ++navigationIntentRef.current
    const sourceUrl = window.location.href
    const sourceRoute = routeRef.current
    let currentPath = id === null ? '/map' : toiletPath(id)
    if (id !== null && sourceRoute?.detail?.id === id) {
      // Polygon lookup is only needed for this canonical detail language link.
      // Keep it out of every visitor's initial map bundle.
      try {
        const { regionToiletPath } = await import('../lib/regionToiletPath')
        currentPath = regionToiletPath(sourceRoute.detail, locale)
      } catch { /* The ordinary detail URL still resolves if its optional chunk fails. */ }
      if (intent !== navigationIntentRef.current || window.location.href !== sourceUrl || routeRef.current !== sourceRoute) return
    }
    const path = localizedPublicPath(currentPath, locale)
    if (!path) return
    try { rememberLocale(window.localStorage, locale) } catch { /* Preference storage is optional. */ }
    const target = path + window.location.search + window.location.hash
    // NAVER fixes label language at SDK load time. Even when the Korean
    // map uses Kakao, its district pages still use NAVER, so discard an SDK
    // loaded in another language before navigating there.
    if (naverMapLanguageNeedsReload(loadedNaverMapLanguage(), naverMapLanguageForLocale(locale))) {
      window.dispatchEvent(new CustomEvent(MAP_NAVIGATION_EVENT, { detail: path }))
      window.location.assign(target)
      return
    }
    routerRef.current.push(target, { scroll: false })
  }, [])
  // Keep the route outside the error boundary so a broken map chunk cannot
  // take the server-provided facility information down with it.
  const mapFailed = appStatus === 'failed'
  return <MapRouteContext.Provider value={{ mounted: appStatus === 'mounted', mapFailed, register }}>
    <MapErrorBoundary onFailure={onFailure}>{route && <DeferredMapApp key={testToiletHash} testToiletHash={testToiletHash} route={route} onNavigate={navigate} onLocaleChange={changeLocale} onMounted={onMounted} />}</MapErrorBoundary>
    {mapFailed && !route?.detail && <main className="app-error">
      <strong>{message(locale, 'error.load')}</strong>
      <button type="button" className="detail-retry" onClick={() => window.location.reload()}>{message(locale, 'map.retry')}</button>
    </main>}
    {children}
  </MapRouteContext.Provider>
}
