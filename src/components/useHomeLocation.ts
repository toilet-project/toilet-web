'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { BrowserLocationError, requestBrowserLocation } from '../lib/browserLocation.ts'
import type { PlaceSearchResult } from '../lib/placeSearchTypes'

type Place = Pick<PlaceSearchResult, 'latitude' | 'longitude' | 'name'>
type HomeLocation =
  | { status: 'ready'; coordinates: { latitude: number; longitude: number }; accuracy?: number; selected?: string }
  | { status: 'checking' | 'prompt' | 'denied' | 'locating' | 'unavailable' | 'unsupported'; coordinates: null }

type HomeState = HomeLocation & { refreshing: boolean; refreshFailed: boolean }
const initial: HomeState = { status: 'checking', coordinates: null, refreshing: false, refreshFailed: false }

// One session belongs to one mounted home. Never share a fix across visits.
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

  async function locate(): Promise<'denied' | undefined> {
    if (disposed || active || !browser.geolocation) return
    const controller = new AbortController()
    active = controller
    const previous = location
    if (previous.coordinates) update(previous, 'pending')
    else update({ status: 'locating', coordinates: null })
    try {
      const { coords: { latitude, longitude, accuracy } } = await requestBrowserLocation(browser.geolocation, controller.signal)
      if (controller.signal.aborted) return
      if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180)
        throw new BrowserLocationError(2)
      // Both cards depend on this reference. An unchanged fix should not repeat their requests.
      const last = previous.coordinates
      const coordinates = last?.latitude === latitude && last.longitude === longitude ? last : { latitude, longitude }
      update({ status: 'ready', coordinates, accuracy: Number.isFinite(accuracy) && accuracy > 0 ? accuracy : undefined })
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof BrowserLocationError && error.code === 1) {
        if (previous.status === 'ready' && previous.selected) update(previous, 'failed')
        else update({ status: 'denied', coordinates: null })
        return 'denied'
      }
      if (previous.coordinates) update(previous, 'failed')
      else update({ status: 'unavailable', coordinates: null })
    } finally {
      if (active === controller) active = undefined
    }
  }

  function permissionChanged() {
    if (disposed || !permission) return
    if (permission.state === 'granted') {
      if (location.status !== 'ready') void locate()
      return
    }
    active?.abort()
    active = undefined
    if (location.status === 'ready' && location.selected) update(location)
    else update({ status: permission.state, coordinates: null })
  }

  async function observe() {
    if (!browser.geolocation) return update({ status: 'unsupported', coordinates: null })
    // Missing or rejected permission queries leave the choice to an explicit click.
    let result: PermissionStatus | undefined
    try { result = await browser.permissions?.query?.({ name: 'geolocation' }) } catch { /* fall back to prompt */ }
    if (disposed) return
    if (!result) {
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
    request: locate,
    // An explicit choice wins over a late browser fix. Never persist the address.
    select({ name, latitude, longitude }: Place) {
      if (disposed || !name.trim() || !(latitude >= 32 && latitude <= 40 && longitude >= 124 && longitude <= 132)) return
      active?.abort()
      active = undefined
      update({ status: 'ready', coordinates: { latitude, longitude }, selected: name })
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
