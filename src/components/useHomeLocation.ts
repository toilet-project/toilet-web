'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { BrowserLocationError, requestBrowserLocation } from '../lib/browserLocation.ts'
import { cancelHomeStartup, takeHomePosition } from '../lib/homeStartup.ts'
import type { PlaceSearchResult } from '../lib/placeSearchTypes'

type Place = Pick<PlaceSearchResult, 'latitude' | 'longitude' | 'name'>
type HomeLocation =
  | { status: 'ready'; coordinates: { latitude: number; longitude: number }; selected?: string }
  | { status: 'checking' | 'prompt' | 'denied' | 'locating' | 'unavailable' | 'unsupported'; coordinates: null }

type HomeState = HomeLocation & { refreshing: boolean; refreshFailed: boolean }
const initial: HomeState = { status: 'checking', coordinates: null, refreshing: false, refreshFailed: false }

const RECENT_MS = 15_000
const RECENT_ACCURACY_METERS = 100

function initialFix(position: GeolocationPosition, started: number) {
  const { timestamp, coords: { latitude, longitude, accuracy } } = position
  const age = Date.now() - Math.floor(timestamp)
  if (!Number.isFinite(timestamp) || age < 0 || age > RECENT_MS) return 'discard'
  // A cache miss already ran a live high-accuracy lookup. Don't ask for it again.
  if (timestamp >= started) return 'fresh'
  if (!Number.isFinite(accuracy) || accuracy < 0 || accuracy > RECENT_ACCURACY_METERS
    || !(latitude >= 32 && latitude <= 40 && longitude >= 124 && longitude <= 132)) return 'discard'
  return 'recent'
}

// Only the browser may retain a position across visits. Never persist it in the app.
export function observeHomeLocation(browser: Pick<Navigator, 'permissions' | 'geolocation'>,
  publish: (location: HomeState) => void) {
  let permission: PermissionStatus | undefined
  let active: AbortController | undefined
  let disposed = false
  let location = initial

  function update(next: HomeLocation, refresh?: 'pending' | 'failed') {
    location = { ...next, refreshing: refresh === 'pending', refreshFailed: refresh === 'failed' }
    publish(location)
  }

  function takeStartup() {
    return typeof navigator !== 'undefined' && browser === navigator ? takeHomePosition() : undefined
  }

  async function queryPermission() {
    try { return await browser.permissions?.query?.({ name: 'geolocation' }) } catch { return undefined }
  }

  // Both cards depend on this reference. An unchanged fix should not repeat their requests.
  function point(latitude: number, longitude: number) {
    const last = location.coordinates
    return last?.latitude === latitude && last.longitude === longitude ? last : { latitude, longitude }
  }

  function showPosition({ coords: { latitude, longitude } }: GeolocationPosition, refresh?: 'pending') {
    if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180)
      throw new BrowserLocationError(2)
    update({ status: 'ready', coordinates: point(latitude, longitude) }, refresh)
  }

  async function locate(initialGrant = false): Promise<'denied' | undefined> {
    if (disposed || active || !browser.geolocation) return
    if (!initialGrant) cancelHomeStartup()
    const controller = new AbortController()
    active = controller
    const startup = initialGrant ? takeStartup() : undefined
    if (startup?.controller) controller.signal.addEventListener('abort', () => startup.controller?.abort(), { once: true })
    if (location.coordinates) update(location, 'pending')
    else update({ status: 'locating', coordinates: null })
    try {
      if (initialGrant) {
        const requestedAt = Date.now()
        const position = await (startup?.fix ?? requestBrowserLocation(browser.geolocation, controller.signal, true, RECENT_MS))
        if (controller.signal.aborted) return
        if (permission?.state !== 'granted') {
          permissionChanged()
          return
        }
        if (position) {
          // The startup script sets the actual request time after its permission check.
          const kind = initialFix(position, startup?.started ?? requestedAt)
          if (kind === 'fresh') {
            showPosition(position)
            return
          }
          if (kind === 'recent') showPosition(position, 'pending')
        } else {
          // The early request may have failed because the user withdrew permission.
          const current = await queryPermission()
          if (controller.signal.aborted) return
          if (current?.state !== 'granted') {
            update({ status: current?.state ?? 'prompt', coordinates: null })
            return
          }
        }
      }
      const fresh = await requestBrowserLocation(browser.geolocation, controller.signal)
      if (!controller.signal.aborted) showPosition(fresh)
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof BrowserLocationError && error.code === 1) {
        if (location.status === 'ready' && location.selected) update(location, 'failed')
        else update({ status: 'denied', coordinates: null })
        return 'denied'
      }
      if (location.coordinates) update(location, 'failed')
      else update({ status: 'unavailable', coordinates: null })
    } finally {
      if (active === controller) active = undefined
    }
  }

  function permissionChanged() {
    if (disposed || !permission) return
    if (permission.state === 'granted') {
      if (location.status !== 'ready') void locate(location.status === 'checking')
      return
    }
    cancelHomeStartup()
    active?.abort()
    active = undefined
    if (location.status === 'ready' && location.selected) update(location)
    else update({ status: permission.state, coordinates: null })
  }

  async function observe() {
    if (!browser.geolocation) {
      cancelHomeStartup()
      return update({ status: 'unsupported', coordinates: null })
    }
    // Missing or rejected permission queries leave the choice to an explicit click.
    const result = await queryPermission()
    if (disposed) return
    if (!result) {
      cancelHomeStartup()
      if (location.status === 'checking') update({ status: 'prompt', coordinates: null })
      return
    }
    permission = result
    permission.addEventListener('change', permissionChanged)
    // A click can precede the query result. Don't interrupt that prompt or request a second fix.
    if (location.status === 'checking' || (permission.state === 'denied' && location.status !== 'locating')) permissionChanged()
  }

  void observe()
  return {
    // Only the button can retry a previously denied request.
    request: () => locate(),
    // An explicit choice wins over a late browser fix. Never persist the address.
    select({ name, latitude, longitude }: Place) {
      if (disposed || !name.trim() || !(latitude >= 32 && latitude <= 40 && longitude >= 124 && longitude <= 132)) return
      cancelHomeStartup()
      active?.abort()
      active = undefined
      update({ status: 'ready', coordinates: point(latitude, longitude), selected: name })
    },
    dispose() {
      disposed = true
      permission?.removeEventListener('change', permissionChanged)
      active?.abort()
    },
  }
}

export function useHomeLocation() {
  const [location, setLocation] = useState<HomeState>(initial)
  const session = useRef<ReturnType<typeof observeHomeLocation> | null>(null)
  useEffect(() => {
    const current = observeHomeLocation(navigator, setLocation)
    session.current = current
    return () => {
      session.current = null
      current.dispose()
    }
  }, [])
  const request = useCallback(async () => session.current?.request(), [])
  const select = useCallback((place: Place) => session.current?.select(place), [])
  const pending = location.status === 'checking' || location.status === 'locating'
  return { ...location, pending, request, select }
}
