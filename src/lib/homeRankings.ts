export const popularMetrics = ['views', 'reviews', 'likes'] as const
export const popularPerPage = 5

/** Localized districts may include their parent city, e.g. 수원시 장안구 or Jangan-gu, Suwon-si. */
export function districtLabel(name: string) {
  return name.split(',')[0].replace(/^.+?시\s*(?=.+구$)|^.+?市(?=.+[区區]$)/u, '')
}

export const rankRanges = ['1-10', '11-50', '51-100'] as const
export type RankRange = typeof rankRanges[number]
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
function list<T>(array: unknown, decode: (value: unknown) => T, limit = 10) {
  valid(Array.isArray(array) && array.length <= limit)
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

export function isPublicRankingNickname(value: string): boolean {
  return value.length <= 30 && value === value.trim() && /^[\p{L}\p{M}\p{N} _-]{2,30}$/u.test(value)
    && /\p{L}/u.test(value) && (value.match(/\p{Nd}/gu)?.length ?? 0) < 7
}

function rankItem(value: unknown, mode: 'masked' | 'published'): RankItem {
  const { rank, level, nickname, isMe } = record(value)
  valid(positive(rank) && positive(level) && typeof isMe === 'boolean')
  valid(typeof nickname === 'string' && (mode === 'published'
    ? isPublicRankingNickname(nickname)
    : /^(?:사용자|[가-힣A-Za-zぁ-んァ-ヺ一-龥]\*\*)$/u.test(nickname)))
  return { rank, level, nickname, isMe }
}

// The temporary preview bridge must never accept raw names, even on a malformed upstream response.
export function decodeRanking(value: unknown, signedIn: boolean, range?: RankRange): Ranking {
  const data = record(value)
  const mode = range ? 'published' : 'masked'
  const [first, last] = (range ?? '1-10').split('-').map(Number)
  const items = list(data.items, item => rankItem(item, mode), last - first + 1)
  if (!range) {
    // The read-only preview can still return competition ranks. It already sorts
    // equal XP by member number. Discard even the initial of each masked name.
    valid(data.me == null && items.every((item, i) => !item.isMe &&
      (item.rank === i + 1 || (i > 0 && item.rank === items[i - 1].rank))))
    return { items: items.map((item, i) => ({ ...item, rank: i + 1, nickname: '사용자' })), me: null }
  }
  valid(items.every((item, i) => item.rank === first + i))
  const mine = items.filter(item => item.isMe)
  const me = data.me == null ? null : rankItem(data.me, mode)
  valid(!me || (me.isMe && (me.rank < first || me.rank > last)))
  valid(mine.length + Number(!!me) <= Number(signedIn))
  return { items, me }
}
