'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { BrowserLocationError, requestBrowserLocation } from '../lib/browserLocation.ts'

type HomeLocation =
  | { status: 'ready'; coordinates: { latitude: number; longitude: number } }
  | { status: 'prompt' | 'denied' | 'locating' | 'unavailable' | 'unsupported'; coordinates: null }

const initial: HomeLocation = { status: 'prompt', coordinates: null }

// One session belongs to one mounted home. Never share a fix across visits.
export function observeHomeLocation(browser: Pick<Navigator, 'permissions' | 'geolocation'>,
  publish: (location: HomeLocation) => void) {
  let permission: PermissionStatus | undefined
  let active: AbortController | undefined
  let disposed = false
  let status: HomeLocation['status'] = 'prompt'

  function update(next: HomeLocation) {
    status = next.status
    publish(next)
  }

  async function locate() {
    if (disposed || active || !browser.geolocation || permission?.state === 'denied') return
    const controller = new AbortController()
    active = controller
    update({ status: 'locating', coordinates: null })
    try {
      const { coords: { latitude, longitude } } = await requestBrowserLocation(browser.geolocation, controller.signal, false)
      if (controller.signal.aborted) return
      if (Number.isFinite(latitude) && Math.abs(latitude) <= 90 && Number.isFinite(longitude) && Math.abs(longitude) <= 180)
        update({ status: 'ready', coordinates: { latitude, longitude } })
      else update({ status: 'unavailable', coordinates: null })
    } catch (error) {
      if (controller.signal.aborted) return
      const denied = error instanceof BrowserLocationError && error.code === 1
      update({ status: denied ? 'denied' : 'unavailable', coordinates: null })
    } finally {
      if (active === controller) active = undefined
    }
  }

  function permissionChanged() {
    if (disposed || !permission) return
    if (permission.state === 'granted') {
      if (status !== 'ready') void locate()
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
    if (status === 'prompt' || permission.state === 'denied') permissionChanged()
  }

  void observe()
  return {
    request() { void locate() },
    dispose() {
      disposed = true
      permission?.removeEventListener('change', permissionChanged)
      active?.abort()
    },
  }
}

export function useHomeLocation() {
  const [location, setLocation] = useState<HomeLocation>(initial)
  const session = useRef<ReturnType<typeof observeHomeLocation> | null>(null)
  useEffect(() => {
    const current = observeHomeLocation(navigator, setLocation)
    session.current = current
    return () => {
      session.current = null
      current.dispose()
    }
  }, [])
  const request = useCallback(() => session.current?.request(), [])
  return { ...location, request }
}
