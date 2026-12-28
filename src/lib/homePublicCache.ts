import { decodePopular, decodeRanking, type PopularList, type Ranking } from './homeRankings.ts'

const rankKey = 'home:anonymous-top:v1'
const districtKey = 'home:public-district:v1'
const lifetime = 60_000
const expiryTimers = new Map<string, ReturnType<typeof setTimeout>>()

function remove(key: string) {
  clearTimeout(expiryTimers.get(key))
  expiryTimers.delete(key)
  try { sessionStorage.removeItem(key) } catch { /* storage unavailable */ }
}

// Drop idle entries even when nobody reads them again. A restored tab keeps
// the original deadline. A suspended document must not erase newer data.
function expire(key: string, until: number) {
  clearTimeout(expiryTimers.get(key))
  expiryTimers.set(key, setTimeout(() => {
    expiryTimers.delete(key)
    try {
      const current = JSON.parse(sessionStorage.getItem(key) ?? 'null')
      if (current?.until === until) remove(key)
    } catch { /* storage unavailable */ }
  }, Math.max(0, until - Date.now())))
}

// Only a single anonymous top ten and a single public district feed survive
// a reload. Never persist a position, account, nickname or signed-in response.
function restore<T>(key: string, scope: string, decode: (data: unknown) => T) {
  try {
    const item = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (!item) return
    const now = Date.now()
    if (item.scope !== scope || !Number.isSafeInteger(item.at) || !Number.isSafeInteger(item.until)
      || item.at > now || item.until <= now || item.until > item.at + lifetime) {
      remove(key)
      return
    }
    expire(key, item.until)
    return { value: decode(item.data), expiresAt: item.until }
  } catch { remove(key) }
}

function save(key: string, scope: string, data: unknown, deadline: number) {
  const at = Date.now()
  const until = Math.min(at + lifetime, deadline)
  if (!Number.isSafeInteger(until) || until <= at) return
  try {
    sessionStorage.setItem(key, JSON.stringify({ at, until, scope, data }))
    expire(key, until)
  } catch { /* storage unavailable */ }
}

export function restoreAnonymousRanking() {
  return restore(rankKey, 'preview', data => ({ ...decodeRanking(data, false), preview: true }))
}
export function saveAnonymousRanking(data: Ranking, deadline: number) {
  save(rankKey, 'preview', decodeRanking(data, false), deadline)
}
export function clearAnonymousRanking() {
  remove(rankKey)
}
export function restoreDistrict(code: string) {
  return restore(districtKey, code, decodePopular)
}
export function saveDistrict(code: string, data: PopularList, deadline: number) {
  if (/^\d{5}$/.test(code)) save(districtKey, code, decodePopular(data), deadline)
}
export function clearDistrict() {
  remove(districtKey)
}
