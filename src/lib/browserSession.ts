import type { AuthProfile } from '../api/auth'

type Profile = AuthProfile | null
type Listener = () => void

// One in-memory snapshot per document. No user data in storage, cookies or server HTML.
export function createBrowserSession(now = Date.now) {
  const listeners = new Set<Listener>()
  let profile: Profile | undefined
  let checkedAt = -Infinity
  let pending: Promise<Profile> | undefined
  let unread = 0
  let countedAt = -Infinity
  let counting: Promise<void> | undefined
  const emit = () => listeners.forEach(listener => listener())
  const subscribe = (listener: Listener) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }

  function set(value: Profile, checked = true) {
    pending = undefined
    if (!value || profile?.userId !== value.userId) {
      unread = 0
      countedAt = -Infinity
      counting = undefined
    }
    profile = value
    if (checked) checkedAt = now()
    emit()
  }

  function read(load: () => Promise<Profile>, fresh = false): Promise<Profile> {
    if (pending) return pending
    if (!fresh && profile !== undefined && now() - checkedAt < 60_000) return Promise.resolve(profile)
    const request: Promise<Profile> = load().then(value => {
      if (request !== pending) throw new DOMException('Session changed', 'AbortError')
      set(value)
      return value
    }).catch(reason => {
      if (pending === request) {
        pending = undefined
        // A failed first read should not block public areas or cache a guest decision.
        if (profile === undefined) set(null, false)
      }
      throw reason
    })
    pending = request
    return request
  }

  function count(owner: string, load: () => Promise<number>, force = false): Promise<void> {
    if (owner !== profile?.userId) return Promise.resolve()
    if (!force && counting) return counting
    if (!force && now() - countedAt < 60_000) return Promise.resolve()
    const request: Promise<void> = load().then(value => {
      if (request !== counting || profile?.userId !== owner) return
      countedAt = now()
      unread = value
      emit()
    }).catch(reason => {
      if (request === counting && profile?.userId === owner) throw reason
    }).finally(() => { if (request === counting) counting = undefined })
    counting = request
    return request
  }

  return {
    subscribe, read, count, set,
    profile: () => profile,
    unread: () => unread,
    expire: () => { checkedAt = -Infinity; pending = undefined },
    remaining: () => Math.max(0, countedAt + 60_000 - now()),
  }
}

export const browserSession = createBrowserSession()
