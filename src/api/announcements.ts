import type { Locale } from '../i18n/locale'
import { createApiUrl } from '../config/api'
import { announcementQuery, decodeAnnouncement, decodeAnnouncementPage, decodeAnnouncements, homeNoticeCount, type NoticeFilters } from '../lib/announcements'

function endpoint(suffix: string) {
  const path = '/api/v1/announcements' + suffix
  return location.origin === 'https://preview.geupddong.com' ? path : createApiUrl(path)
}

async function read(signal: AbortSignal, locale: Locale, suffix: string) {
  const language = locale === 'ko' ? '' : (suffix.includes('?') ? '&' : '?') + 'locale=' + locale
  return fetch(endpoint(suffix + language), { credentials: 'omit', cache: 'no-store', signal })
}

async function json(response: Response): Promise<unknown> {
  if (!response.ok) throw Error('Announcements unavailable')
  return response.json()
}

export async function loadAnnouncements(locale: Locale, signal: AbortSignal) {
  const response = await read(signal, locale, '?size=' + homeNoticeCount)
  return decodeAnnouncements(await json(response))
}

export async function searchAnnouncements(filters: NoticeFilters, page: number, locale: Locale, signal: AbortSignal) {
  const response = await read(signal, locale, '/search?' + announcementQuery(filters, page))
  return decodeAnnouncementPage(await json(response), page, filters.sort)
}

export async function loadAnnouncement(id: number, locale: Locale, signal: AbortSignal) {
  const response = await read(signal, locale, '/' + id)
  return response.status === 404 ? null : decodeAnnouncement(await json(response), id)
}

// Count a displayed article once in the tab. Never share a visitor ID across notices.
const pendingViews = new Set<number>()
export async function recordAnnouncementView(id: number) {
  const key = 'notice-view:' + id
  if (pendingViews.has(id)) return
  pendingViews.add(id)
  try {
    const stored = sessionStorage.getItem(key)
    if (stored === 'seen') return
    const sessionId = stored || crypto.randomUUID()
    if (!stored) sessionStorage.setItem(key, sessionId)
    const res = await fetch(endpoint('/' + id + '/views'), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ sessionId }), credentials: 'omit', cache: 'no-store',
    })
    if (res.ok) sessionStorage.setItem(key, 'seen')
  } catch {
    // Storage and statistics are optional. Reading the notice must always work.
  } finally {
    pendingViews.delete(id)
  }
}
