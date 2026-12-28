import { createHash } from 'node:crypto'
import { isLocale, type Locale } from '../i18n/locale.ts'

type Statement = {
  bind(...values: (number | string)[]): Statement
  all(): Promise<{ results: unknown[] }>
}
export type AnnouncementPreviewDb = {
  prepare(sql: string): Statement
  batch(statements: Statement[]): Promise<{ results: unknown[] }[]>
}

const published = " WHERE visible = 1 AND published_at <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now')"
const visible = ' FROM announcement' + published
const summary = 'SELECT announcement_id AS id, title, published_at AS publishedAt'
const counted = summary + ', coalesce(view_count, 0) AS viewCount'
const withViews = ' LEFT JOIN announcement_views USING (announcement_id)'
const newest = ' ORDER BY published_at DESC, announcement_id DESC'

// Resolve the displayed title and body together, before applying search or pagination.
// The default feed keeps its indexed query without a translation lookup.
function localizedSource(locale: Locale) {
  if (locale === 'ko') return { table: 'announcement', params: [] as string[] }
  return {
    table: `(SELECT a.announcement_id, a.visible, a.published_at,
      coalesce(t.title, a.title) AS title, coalesce(t.content, a.content) AS content
      FROM announcement a LEFT JOIN announcement_translation t
      ON t.announcement_id = a.announcement_id AND t.locale = ?)`,
    params: [locale],
  }
}

function validDay(day: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)) return false
  const parsed = new Date(day)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(day)
}

function searchFilters(params: URLSearchParams) {
  const allowed = new Set(['page', 'size', 'q', 'from', 'to', 'sort'])
  for (const key of params.keys()) if (!allowed.delete(key)) return null
  const sort = params.get('sort')
  if (sort !== null && sort !== 'views') return null
  const page = params.get('page') ?? '0', size = params.get('size') ?? '8'
  if (!/^\d+$/.test(page) || Number(page) > 2147483647 ||
      !/^\d+$/.test(size) || Number(size) < 1 || Number(size) > 20) return null
  const q = params.get('q')?.trim() ?? ''
  if (q.length > 100 || /[\p{Cc}\p{Cs}]/u.test(q)) return null
  const from = params.get('from'), to = params.get('to')
  if ((from !== null && !validDay(from)) || (to !== null && !validDay(to)) || (from && to && from > to)) return null
  return { page: Number(page), size: Number(size), q, from, to, sort }
}

async function search(db: AnnouncementPreviewDb, filters: NonNullable<ReturnType<typeof searchFilters>>, locale: Locale) {
  const { page, size, q, from, to } = filters
  const { table, params } = localizedSource(locale)
  const values: (string | number)[] = [...params]
  let where = ' FROM ' + table + published
  if (q) {
    where += ' AND (instr(lower(title), lower(?)) > 0 OR instr(lower(content), lower(?)) > 0)'
    values.push(q, q)
  }
  // Keep the indexed UTC column untouched. The next KST midnight is 15:00 UTC on the specified day.
  if (from) {
    where += " AND published_at >= strftime('%Y-%m-%dT%H:%M:%SZ', ?, '-9 hours')"
    values.push(from)
  }
  if (to) {
    where += " AND published_at < strftime('%Y-%m-%dT%H:%M:%SZ', ?, '+15 hours')"
    values.push(to)
  }
  // Sort before pagination and again after the totals join, including deterministic ties.
  const order = filters.sort === 'views' ? 'viewCount DESC, ' : ''
  // One D1 read returns a consistent count even if the requested page is empty.
  const { results } = await db.prepare(`
    WITH matches AS (SELECT announcement_id, title, published_at${where}),
         page AS (${counted} FROM matches${withViews}
           ORDER BY ${order}published_at DESC, announcement_id DESC LIMIT ? OFFSET ?)
    SELECT page.*, totals.totalElements
    FROM (SELECT count(*) AS totalElements FROM matches) totals LEFT JOIN page ON 1
    ORDER BY ${order}page.publishedAt DESC, page.id DESC
  `).bind(...values, size, page * size).all()
  const rows = results as { id: number | null; title: string; publishedAt: string; viewCount: number; totalElements: number }[]
  const totalElements = rows[0].totalElements
  const items = rows.flatMap(({ id, title, publishedAt, viewCount }) => id === null ? [] : [{ id, title, publishedAt, viewCount }])
  return { items, page, size, totalElements, totalPages: Math.ceil(totalElements / size) }
}

const maxViewBytes = 128
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i

async function viewSession(request: Request) {
  const { headers } = request
  const site = headers.get('sec-fetch-site')
  if (headers.get('origin') !== 'https://preview.geupddong.com' || (site !== null && site !== 'same-origin') ||
      headers.has('authorization') || headers.has('cookie')) return 403
  if (headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') return 415
  if (Number(headers.get('content-length')) > maxViewBytes) return 413
  const reader = request.body?.getReader()
  if (!reader) return 400
  try {
    const chunks: Uint8Array[] = []
    let length = 0
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > maxViewBytes) { await reader.cancel(); return 413 }
      chunks.push(value)
    }
    const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (typeof data?.sessionId !== 'string' || !uuid.test(data.sessionId) || Object.keys(data).length !== 1) return 400
    return data.sessionId.toLowerCase() as string
  } catch {
    return 400
  } finally {
    reader.releaseLock()
  }
}

// Only the counter persists. A single D1 transaction checks visibility, increments
// once per KST day, and forgets previous days' per-notice digests on the next write.
async function recordView(db: AnnouncementPreviewDb, id: number, session: string) {
  const day = new Date(Date.now() + 9 * 3600_000).toISOString().slice(0, 10)
  const digest = createHash('sha256').update([day, id, session].join(':')).digest('hex')
  const [, counted] = await db.batch([
    db.prepare('DELETE FROM announcement_view_sessions WHERE kst_day < ?').bind(day),
    db.prepare('INSERT INTO announcement_views (announcement_id, view_count) ' +
      'SELECT announcement_id, NOT EXISTS(SELECT 1 FROM announcement_view_sessions ' +
      'WHERE kst_day = ? AND announcement_id = ? AND session_digest = ?)' + visible + ' AND announcement_id = ? ' +
      'ON CONFLICT (announcement_id) DO UPDATE SET view_count = view_count + excluded.view_count ' +
      'RETURNING announcement_id').bind(day, id, digest, id),
    db.prepare('INSERT OR IGNORE INTO announcement_view_sessions (kst_day, announcement_id, session_digest) ' +
      'SELECT ?, announcement_id, ?' + visible + ' AND announcement_id = ?').bind(day, digest, id),
  ])
  return counted.results.length > 0
}

// Only published notices may be read or counted. No preview operation edits notice content.
export async function previewAnnouncements(request: Request, indexable: string | undefined,
  connect: () => Promise<AnnouncementPreviewDb | undefined>) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' }
  const missing = () => new Response(null, { status: 404, headers })
  const url = new URL(request.url)
  const path = /^\/api\/v1\/announcements(?:\/(search|[1-9]\d*)(\/views)?)?$/.exec(url.pathname)
  const view = !!path?.[2]
  if (indexable !== 'false' || url.origin !== 'https://preview.geupddong.com' ||
      request.method !== (view ? 'POST' : 'GET') || !path || (view && path[1] === 'search') ||
      (view && url.search)) return missing()
  const locale = url.searchParams.get('locale') ?? 'ko'
  if (!isLocale(locale) || url.searchParams.getAll('locale').length > 1) return new Response(null, { status: 400, headers })
  url.searchParams.delete('locale')
  if (path[1] && path[1] !== 'search' && url.search) return missing()
  if (!path[1] && url.search && !/^\?size=/.test(url.search)) return missing()
  if (!path[1] && url.search && !/^\?size=([1-9]|1\d|20)$/.test(url.search)) return new Response(null, { status: 400, headers })
  const filters = path[1] === 'search' ? searchFilters(url.searchParams) : undefined
  if (filters === null) return new Response(null, { status: 400, headers })
  const id = path[1] && !filters ? Number(path[1]) : null
  if (id !== null && !Number.isSafeInteger(id)) return missing()
  const session = view ? await viewSession(request) : undefined
  if (typeof session === 'number') return new Response(null, { status: session, headers })
  try {
    const db = await connect()
    if (!db) return missing()
    if (id !== null && session) {
      return (await recordView(db, id, session)) ? new Response(null, { status: 204, headers }) : missing()
    }
    if (filters) return Response.json(await search(db, filters, locale), { headers })
    const { table, params } = localizedSource(locale)
    const { results } = id === null
      ? await db.prepare(summary + ' FROM ' + table + published + newest + ' LIMIT ?')
          .bind(...params, Number(url.searchParams.get('size') ?? 20)).all()
      : await db.prepare(counted + ', content FROM ' + table + withViews + published + ' AND announcement_id = ?')
          .bind(...params, id).all()
    if (id !== null && !results.length) return missing()
    return Response.json(id === null ? results : results[0], { headers })
  } catch {
    return new Response(null, { status: 503, headers })
  }
}
