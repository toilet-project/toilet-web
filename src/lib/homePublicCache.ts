import { decodePopular, decodeRanking, type PopularList, type Ranking } from './homeRankings.ts'

const rankKey = 'home:anonymous-top:v1'
const districtKey = 'home:public-district:v1'
const lifetime = 60_000

// Only a single anonymous top ten and a single public district feed survive
// a reload. Never persist a position, account, nickname or signed-in response.
function restore<T>(key: string, scope: string, decode: (data: unknown) => T) {
  try {
    const item = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (!item) return
    const now = Date.now()
    if (item.scope !== scope || !Number.isSafeInteger(item.at) || !Number.isSafeInteger(item.until)
      || item.at > now || item.until <= now || item.until > item.at + lifetime) {
      sessionStorage.removeItem(key)
      return
    }
    return { value: decode(item.data), expiresAt: item.until }
  } catch { /* Optional browser cache. The request remains authoritative. */ }
}

function save(key: string, scope: string, data: unknown, deadline: number) {
  const at = Date.now()
  const until = Math.min(at + lifetime, deadline)
  if (until <= at) return
  try { sessionStorage.setItem(key, JSON.stringify({ at, until, scope, data })) } catch { /* storage unavailable */ }
}

export function restoreAnonymousRanking() {
  return restore(rankKey, 'preview', data => ({ ...decodeRanking(data, false), preview: true }))
}
export function saveAnonymousRanking(data: Ranking, deadline: number) {
  save(rankKey, 'preview', decodeRanking(data, false), deadline)
}
export function clearAnonymousRanking() {
  try { sessionStorage.removeItem(rankKey) } catch { /* storage unavailable */ }
}
export function restoreDistrict(code: string) {
  return restore(districtKey, code, decodePopular)
}
export function saveDistrict(code: string, data: PopularList, deadline: number) {
  if (/^\d{5}$/.test(code)) save(districtKey, code, decodePopular(data), deadline)
}
export function clearDistrict() {
  try { sessionStorage.removeItem(districtKey) } catch { /* storage unavailable */ }
}
