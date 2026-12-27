'use client'

import { useCallback, useEffect, useRef, useSyncExternalStore } from 'react'
import { AuthExpiredError, clearSession, getCurrentUser } from '../api/auth'
import { fetchUnreadNotificationCount } from '../api/notifications'
import { RANKING_CONSENT_CHANGED } from '../api/rankingConsent'
import { browserSession as session } from './browserSession'

export function useSessionProfile() {
  const profile = useSyncExternalStore(session.subscribe, session.profile, () => undefined)
  useEffect(() => { void getCurrentUser(false).catch(() => undefined) }, [])
  return profile
}

export function refreshUnreadCount() {
  const owner = session.profile()?.userId
  if (owner) void session.count(owner, fetchUnreadNotificationCount, true).catch(reason => {
    if (reason instanceof AuthExpiredError && session.profile()?.userId === owner) clearSession()
  })
}

// Called only by the active header. Keep the polling deadline across route changes.
export function useHeaderNotifications(owner: string | undefined, onExpired: () => void) {
  const unread = useSyncExternalStore(session.subscribe, session.unread, () => 0)
  const expire = useRef(onExpired)
  useEffect(() => { expire.current = onExpired }, [onExpired])
  const refresh = useCallback(async (force = true) => {
    if (!owner) return
    try { await session.count(owner, fetchUnreadNotificationCount, force) }
    catch (reason) {
      if (reason instanceof AuthExpiredError && session.profile()?.userId === owner) expire.current()
    }
  }, [owner])

  useEffect(() => {
    let active = true
    let timer: number | undefined
    const schedule = async () => {
      if (!active || !owner || document.hidden) return
      await refresh(false)
      if (active) {
        window.clearTimeout(timer)
        timer = window.setTimeout(schedule, session.remaining() || 60_000)
      }
    }
    const resume = async () => {
      if (document.hidden) return
      window.clearTimeout(timer)
      try { await getCurrentUser() }
      catch { /* Retain the current controls through a temporary network failure. */ }
      if (session.profile()?.userId === owner) void schedule()
    }
    const restore = (event: PageTransitionEvent) => { if (event.persisted) void resume() }
    const policyChanged = () => session.expire()
    const signedOut = () => clearSession()
    const channel = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('geupddong-session') : null
    channel?.addEventListener('message', signedOut)
    void schedule()
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('pageshow', restore)
    window.addEventListener(RANKING_CONSENT_CHANGED, policyChanged)
    return () => {
      active = false
      window.clearTimeout(timer)
      channel?.close()
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('pageshow', restore)
      window.removeEventListener(RANKING_CONSENT_CHANGED, policyChanged)
    }
  }, [owner, refresh])

  return { unread: owner ? unread : 0, refresh }
}
