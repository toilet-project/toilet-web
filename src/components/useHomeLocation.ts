'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { BrowserLocationError, requestBrowserLocation } from '../lib/browserLocation.ts'

type HomeLocation =
  | { status: 'ready'; coordinates: { latitude: number; longitude: number } }
  | { status: 'prompt' | 'denied' | 'locating' | 'unavailable' | 'unsupported'; coordinates: null }

type HomeState = HomeLocation & { refreshing: boolean; refreshFailed: boolean }
const initial: HomeState = { status: 'prompt', coordinates: null, refreshing: false, refreshFailed: false }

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
    const previous = location.coordinates
    if (previous) update({ status: 'ready', coordinates: previous }, 'pending')
    else update({ status: 'locating', coordinates: null })
    try {
      const { coords: { latitude, longitude } } = await requestBrowserLocation(browser.geolocation, controller.signal, false)
      if (controller.signal.aborted) return
      if (!Number.isFinite(latitude) || Math.abs(latitude) > 90 || !Number.isFinite(longitude) || Math.abs(longitude) > 180)
        throw new BrowserLocationError(2)
      // Both cards depend on this reference. An unchanged fix should not repeat their requests.
      const coordinates = previous?.latitude === latitude && previous.longitude === longitude ? previous : { latitude, longitude }
      update({ status: 'ready', coordinates })
    } catch (error) {
      if (controller.signal.aborted) return
      if (error instanceof BrowserLocationError && error.code === 1) {
        update({ status: 'denied', coordinates: null })
        return 'denied'
      }
      if (previous) update({ status: 'ready', coordinates: previous }, 'failed')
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
    update({ status: permission.state, coordinates: null })
  }

  async function observe() {
    if (!browser.geolocation) return update({ status: 'unsupported', coordinates: null })
    // Missing or rejected permission queries leave the choice to an explicit click.
    if (!browser.permissions?.query) return
    let result: PermissionStatus
    try { result = await browser.permissions.query({ name: 'geolocation' }) } catch { return }
    if (disposed) return
    permission = result
    permission.addEventListener('change', permissionChanged)
    // A click can precede the query result. Don't interrupt that prompt or request a second fix.
    if (location.status === 'prompt' || (permission.state === 'denied' && location.status !== 'locating')) permissionChanged()
  }

  void observe()
  return {
    // Only the button can retry a previously denied request.
    request: locate,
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
  return { ...location, request }
}
