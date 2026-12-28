export type Announcement = { id: number; title: string; publishedAt: string; viewCount?: number }
export type NoticeFilters = { q: string; from: string; to: string; sort?: 'views' }
export const noticePageSize = 8
export const homeNoticeCount = 4

export type NoticePage = ReturnType<typeof decodeAnnouncementPage>

// Follow the selected order. Fetch another page only when the reader crosses its edge.
export function adjacentNotice(result: NoticePage | undefined, page: number, id: number | undefined, direction: 'older' | 'newer') {
  if (!result || id == null) return null
  const index = result.items.findIndex(item => item.id === id)
  if (index < 0) return null
  const step = direction === 'older' ? 1 : -1
  const item = result.items[index + step]
  if (item) return { page, item }
  const target = page + step
  if (target < 0 || target >= result.totalPages) return null
  return { page: target, edge: step === 1 ? 'first' as const : 'last' as const }
}

const postedDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short' })
export function announcementDate(at: string) {
  return postedDate.format(new Date(at)).replaceAll('-', '.')
}

function summary(item: unknown): Announcement {
  const { id, title, publishedAt, viewCount } = (item ?? {}) as Partial<Announcement>
  if (typeof id !== 'number' || !Number.isSafeInteger(id) || id < 1 ||
      typeof title !== 'string' || !title.trim() || title.length > 100 ||
      typeof publishedAt !== 'string' || !Number.isFinite(Date.parse(publishedAt))) {
    throw Error('Invalid announcement')
  }
  if (viewCount !== undefined && (!Number.isSafeInteger(viewCount) || viewCount < 0)) throw Error('Invalid view count')
  return { id, title, publishedAt, ...(viewCount !== undefined && { viewCount }) }
}

export function decodeAnnouncements(data: unknown, sort?: NoticeFilters['sort']) {
  if (!Array.isArray(data) || data.length > 20) throw Error('Invalid announcements')
  return data.map(summary).sort((a, b) =>
    (sort === 'views' ? (b.viewCount ?? 0) - (a.viewCount ?? 0) : 0) ||
    Date.parse(b.publishedAt) - Date.parse(a.publishedAt) || b.id - a.id)
}

export function announcementQuery(filters: NoticeFilters, page: number) {
  const params = new URLSearchParams({ page: String(page), size: String(noticePageSize) })
  const { q, from, to } = filters
  if (filters.sort) params.set('sort', filters.sort)
  if (q.trim()) params.set('q', q.trim())
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  return params.toString()
}

export function decodeAnnouncementPage(data: unknown, expectedPage: number, sort?: NoticeFilters['sort']) {
  const { items, page, size, totalElements, totalPages } = (data ?? {}) as Record<string, unknown>
  if (page !== expectedPage || size !== noticePageSize || typeof totalElements !== 'number' ||
      !Number.isSafeInteger(totalElements) || totalElements < 0 || typeof totalPages !== 'number' ||
      totalPages !== Math.ceil(totalElements / noticePageSize) || !Array.isArray(items) || items.length > noticePageSize) {
    throw Error('Invalid announcement page')
  }
  return { items: decodeAnnouncements(items, sort), totalElements, totalPages }
}

export type NoticeDetail = Announcement & { content: string; image?: { src: string; alt: string } }

export function decodeAnnouncement(data: unknown, expectedId: number): NoticeDetail {
  const item = summary(data)
  const { content } = data as { content?: unknown }
  if (item.id !== expectedId || typeof content !== 'string' || !content.trim() || content.length > 5000) {
    throw Error('Invalid announcement content')
  }
  const { image } = data as { image?: { src?: unknown; alt?: unknown } }
  if (image == null) return { ...item, content }
  const { src, alt } = image
  if (typeof src !== 'string' || src.length > 699076 || !/^data:image\/(?:png|jpeg);base64,[a-zA-Z0-9+/]+={0,2}$/.test(src) ||
      typeof alt !== 'string' || !alt.trim() || alt.length > 100) return { ...item, content }
  return { ...item, content, image: { src, alt } }
}

// Only bundled screenshots can be referenced from the launch article.
const screenshots = new Map([
  ['nearest', [774, 720]], ['popular', [776, 720]], ['ranking', [774, 720]],
  ['location', [508, 88]], ['nav', [424, 92]],
  ['achievements', [1584, 444]], ['levels', [1584, 444]],
])

// A small block format keeps existing plain text literal. Never turn HTML or arbitrary URLs into elements.
export function noticeBlocks(content: string) {
  const blocks = content.replaceAll('\r\n', '\n').split(/^(## .{1,100})$|\n[ \t]*\n+/m)
  return blocks.filter(Boolean).map(part => part.trim()).filter(Boolean).map(block => {
    const heading = /^## (.{1,100})$/.exec(block)
    if (heading) return { type: 'heading', text: heading[1] } as const
    const picture = /^!\[([^\]\n]{1,100})\]\((\/notices\/home-20261228\/([a-z]+)\.png)\)$/.exec(block)
    const size = picture && screenshots.get(picture[3])
    if (picture && size) {
      return { type: 'screenshot', text: picture[1], src: picture[2], width: size[0], height: size[1] } as const
    }
    return { type: 'paragraph', text: block } as const
  })
}
