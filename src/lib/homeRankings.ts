export const popularMetrics = ['views', 'reviews', 'likes'] as const
export type Metric = typeof popularMetrics[number]
type PopularItem = { id: number; name: string; count: number; rating?: number; translations: Record<string, string> }
export type PopularList = Record<Metric, PopularItem[]>
export type RankItem = { rank: number; level: number; nickname: string; isMe: boolean }
export type Ranking = { items: RankItem[]; me: RankItem | null }

function valid(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid home list')
}
function positive(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n > 0
}
function record(value: unknown): Record<string, unknown> {
  valid(value && typeof value === 'object' && !Array.isArray(value))
  return value as Record<string, unknown>
}
function list<T>(array: unknown, decode: (value: unknown) => T) {
  valid(Array.isArray(array) && array.length <= 10)
  return array.map(decode)
}

function popularItem(value: unknown): PopularItem {
  const { id, name, count, rating, translations } = record(value)
  valid(positive(id) && positive(count) && typeof name === 'string' && name.trim() && name.length <= 500)
  valid(rating == null || (typeof rating === 'number' && rating >= 0 && rating <= 5))
  const names: Record<string, string> = {}
  for (const [locale, text] of Object.entries(record(translations ?? {}))) {
    if (/^(en|ja|zh[-_](cn|hk|tw))$/i.test(locale) && typeof text === 'string' && text.length <= 500) names[locale] = text
  }
  return { id, name, count, rating: rating ?? undefined, translations: names }
}

export function decodePopular(value: unknown): PopularList {
  const { views, reviews, likes } = record(value)
  return { views: list(views, popularItem), reviews: list(reviews, popularItem), likes: list(likes, popularItem) }
}

function rankItem(value: unknown): RankItem {
  const { rank, level, nickname, isMe } = record(value)
  valid(positive(rank) && positive(level) && typeof isMe === 'boolean')
  valid(typeof nickname === 'string' && /^(?:사용자|[가-힣A-Za-zぁ-んァ-ヺ一-龥]\*\*)$/u.test(nickname))
  return { rank, level, nickname, isMe }
}

// Identity comes only from the authenticated response. Masked names and tied ranks are not unique.
export function decodeRanking(value: unknown, signedIn: boolean): Ranking {
  const data = record(value)
  const items = list(data.items, rankItem)
  const mine = items.filter(item => item.isMe)
  const me = data.me == null ? null : rankItem(data.me)
  valid((!me || me.isMe) && mine.length + Number(!!me) <= Number(signedIn))
  return { items, me }
}
