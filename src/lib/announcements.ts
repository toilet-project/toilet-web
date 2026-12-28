export type Announcement = { id: number; title: string; publishedAt: string }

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
  return data.map(summary)
}

export function decodeAnnouncement(data: unknown, expectedId: number) {
  const item = summary(data)
  const { content } = data as { content?: unknown }
  if (item.id !== expectedId || typeof content !== 'string' || !content.trim() || content.length > 5000) {
    throw Error('Invalid announcement content')
  }
  return { ...item, content }
}
