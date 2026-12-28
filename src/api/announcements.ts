import { createApiUrl } from '../config/api'
import { decodeAnnouncement, decodeAnnouncements } from '../lib/announcements'

async function read(signal: AbortSignal, id?: number): Promise<unknown> {
  const path = '/api/v1/announcements' + (id === undefined ? '' : '/' + id)
  const url = location.origin === 'https://preview.geupddong.com' ? path : createApiUrl(path)
  const result = await fetch(url, { credentials: 'omit', cache: 'no-store', signal })
  if (id && result.status === 404) return null
  if (!result.ok) throw Error('Announcements unavailable')
  return result.json()
}

export async function loadAnnouncements(signal: AbortSignal) {
  return decodeAnnouncements(await read(signal))
}

export async function loadAnnouncement(id: number, signal: AbortSignal) {
  const data = await read(signal, id)
  return data === null ? null : decodeAnnouncement(data, id)
}
