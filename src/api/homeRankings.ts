import { createApiUrl } from '../config/api'
import { decodePopular, decodeRanking, type RankRange } from '../lib/homeRankings'
import { fetchSessionRead } from './session'
import { takeHomePopular } from '../lib/homeStartup'

export async function loadPopular(code: string, signal: AbortSignal) {
  if (!/^\d{5}$/.test(code)) throw new Error('Invalid district')
  const query = '?sigunguCode=' + code
  const preview = typeof location !== 'undefined' && location.origin === 'https://preview.geupddong.com'
  const url = preview ? '/api/home-preview' + query : createApiUrl('/api/v1/toilets/popular' + query)
  const early = takeHomePopular(url, signal)
  const started = early?.started ?? Date.now()
  const warmed = early && await early.response
  signal.throwIfAborted()
  early?.controller.signal.throwIfAborted()
  const response = warmed ?? await fetch(url, { cache: 'no-store', credentials: 'omit', signal })
  if (!response.ok) throw new Error('Home list unavailable')
  let expiresAt = Infinity
  if (preview) {
    const ttl = Number(response.headers.get('X-Home-Preview-TTL'))
    if (!(ttl > 0 && ttl <= 7_200_000)) throw new Error('Home preview unavailable')
    expiresAt = started + ttl
  }
  return { value: decodePopular(await response.json()), expiresAt }
}

export async function loadRanking(signedIn: boolean, range: RankRange, signal: AbortSignal) {
  const url = createApiUrl('/api/v1/growth/ranking' + (range === '1-10' ? '' : '?range=' + range))
  const response = signedIn ? await fetchSessionRead(url, signal)
    : await fetch(url, { cache: 'no-store', credentials: 'omit', signal })
  if (!response.ok) throw new Error('Home list unavailable')
  return { value: decodeRanking(await response.json(), signedIn, range), expiresAt: Infinity }
}
