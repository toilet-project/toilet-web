import { createApiUrl } from '../config/api'
import { decodePopular, decodeRanking, type RankRange } from '../lib/homeRankings'
import { fetchSessionRead } from './session'

async function read(query: string, path: string, signal: AbortSignal, signedIn = false) {
  const options = { cache: 'no-store', credentials: 'omit', signal } as const
  if (location.origin === 'https://preview.geupddong.com') {
    const response = await fetch('/api/home-preview?' + query, options)
    if (response.ok) return { data: await response.json(), preview: true }
    if (response.status !== 404) throw new Error('Home preview unavailable')
  }
  const url = createApiUrl(path)
  const response = signedIn ? await fetchSessionRead(url) : await fetch(url, options)
  if (!response.ok) throw new Error('Home list unavailable')
  return { data: await response.json(), preview: false }
}

export async function loadPopular(code: string, signal: AbortSignal) {
  if (!/^\d{5}$/.test(code)) throw new Error('Invalid district')
  const query = 'sigunguCode=' + code
  const { data } = await read(query, '/api/v1/toilets/popular?' + query, signal)
  return decodePopular(data)
}

export async function loadRanking(signedIn: boolean, range: RankRange, signal: AbortSignal) {
  const path = '/api/v1/growth/ranking' + (range === '1-10' ? '' : '?range=' + range)
  const { data, preview } = await read('ranking=1', path, signal, signedIn)
  // The temporary connector only serves the first ten public rows.
  if (preview && range !== '1-10') return { items: [], me: null, preview }
  return { ...decodeRanking(data, signedIn && !preview, preview ? undefined : range), preview }
}
