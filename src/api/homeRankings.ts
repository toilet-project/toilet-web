import { createApiUrl } from '../config/api'
import { decodePopular, decodeRanking, type RankRange } from '../lib/homeRankings'
import { fetchSessionRead } from './session'
import { takeHomePopular, takeHomeRanking } from '../lib/homeStartup'

export function homePreview() {
  return typeof location !== 'undefined' && location.origin === 'https://preview.geupddong.com'
}

async function read(query: string, path: string, signal: AbortSignal, signedIn = false) {
  const options = { cache: 'no-store', credentials: 'omit', signal } as const
  const preview = homePreview()
  const url = preview ? '/api/home-preview?' + query : createApiUrl(path)
  const early = query !== 'ranking=1' ? takeHomePopular(url, signal)
    : preview && !signedIn ? takeHomeRanking(signal) : undefined
  const started = early?.started ?? Date.now()
  const warmed = early && await early.response
  signal.throwIfAborted()
  early?.controller.signal.throwIfAborted()
  const response = warmed ?? (signedIn && !preview ? await fetchSessionRead(url, signal) : await fetch(url, options))
  if (preview) {
    const ttl = Number(response.headers.get('X-Home-Preview-TTL'))
    if (!response.ok || !(ttl > 0 && ttl <= 7_200_000)) throw new Error('Home preview unavailable')
    return { data: await response.json(), preview: true, expiresAt: started + ttl }
  }
  if (!response.ok) throw new Error('Home list unavailable')
  return { data: await response.json(), preview: false, expiresAt: Infinity }
}

export async function loadPopular(code: string, signal: AbortSignal) {
  if (!/^\d{5}$/.test(code)) throw new Error('Invalid district')
  const query = 'sigunguCode=' + code
  const { data, expiresAt } = await read(query, '/api/v1/toilets/popular?' + query, signal)
  return { value: decodePopular(data), expiresAt }
}

export async function loadRanking(signedIn: boolean, range: RankRange, signal: AbortSignal) {
  const path = '/api/v1/growth/ranking' + (range === '1-10' ? '' : '?range=' + range)
  const { data, preview, expiresAt } = await read('ranking=1', path, signal, signedIn)
  return { value: { ...decodeRanking(data, signedIn && !preview, preview ? undefined : range), preview }, expiresAt }
}
