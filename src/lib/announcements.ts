export type Announcement = { id: number; title: string; publishedAt: string }
export type NoticeFilters = { q: string; from: string; to: string }
export const noticePageSize = 8

const postedDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short' })
export function announcementDate(at: string) {
  return postedDate.format(new Date(at)).replaceAll('-', '.')
}

function summary(item: unknown): Announcement {
  const { id, title, publishedAt } = (item ?? {}) as Partial<Announcement>
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 ||
      typeof title !== 'string' || !title.trim() || title.length > 100 ||
      typeof publishedAt !== 'string' || !Number.isFinite(Date.parse(publishedAt))) {
    throw Error('Invalid announcement')
  }
  return { id, title, publishedAt }
}

export function decodeAnnouncements(data: unknown) {
  if (!Array.isArray(data) || data.length > 20) throw Error('Invalid announcements')
  return data.map(summary).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || b.id - a.id)
}

export function announcementQuery(filters: NoticeFilters, page: number) {
  const params = new URLSearchParams({ page: String(page), size: String(noticePageSize) })
  const { q, from, to } = filters
  if (q.trim()) params.set('q', q.trim())
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  return params.toString()
}

export function decodeAnnouncementPage(data: unknown, expectedPage: number) {
  const { items, page, size, totalElements, totalPages } = (data ?? {}) as Record<string, unknown>
  if (page !== expectedPage || size !== noticePageSize || typeof totalElements !== 'number' ||
      !Number.isSafeInteger(totalElements) || totalElements < 0 || typeof totalPages !== 'number' ||
      totalPages !== Math.ceil(totalElements / noticePageSize) || !Array.isArray(items) || items.length > noticePageSize) {
    throw Error('Invalid announcement page')
  }
  return { items: decodeAnnouncements(items), totalElements, totalPages }
}

export function decodeAnnouncement(data: unknown, expectedId: number) {
  const item = summary(data)
  const { content } = data as { content?: unknown }
  if (item.id !== expectedId || typeof content !== 'string' || !content.trim() || content.length > 5000) {
    throw Error('Invalid announcement content')
  }
  return { ...item, content }
}
