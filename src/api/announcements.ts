import { createApiUrl } from '../config/api'
import { announcementQuery, decodeAnnouncement, decodeAnnouncementPage, decodeAnnouncements, homeNoticeCount, type NoticeFilters } from '../lib/announcements'

async function read(signal: AbortSignal, suffix = ''): Promise<Response> {
  const path = '/api/v1/announcements' + suffix
  const url = location.origin === 'https://preview.geupddong.com' ? path : createApiUrl(path)
  return fetch(url, { credentials: 'omit', cache: 'no-store', signal })
}

async function json(response: Response): Promise<unknown> {
  if (!response.ok) throw Error('Announcements unavailable')
  return response.json()
}

export async function loadAnnouncements(signal: AbortSignal) {
  const response = await read(signal, '?size=' + homeNoticeCount)
  return decodeAnnouncements(await json(response))
}

export async function searchAnnouncements(filters: NoticeFilters, page: number, signal: AbortSignal) {
  const response = await read(signal, '/search?' + announcementQuery(filters, page))
  return decodeAnnouncementPage(await json(response), page)
}

export async function loadAnnouncement(id: number, signal: AbortSignal) {
  const response = await read(signal, '/' + id)
  return response.status === 404 ? null : decodeAnnouncement(await json(response), id)
}
