type Statement = {
  bind(...values: (number | string)[]): Statement
  all(): Promise<{ results: unknown[] }>
}
export type AnnouncementPreviewDb = { prepare(sql: string): Statement }

const visible = " FROM announcement WHERE visible = 1 AND published_at <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now')"
const summary = 'SELECT announcement_id AS id, title, published_at AS publishedAt'
const newest = ' ORDER BY published_at DESC, announcement_id DESC'

function validDay(day: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(day)) return false
  const parsed = new Date(day)
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().startsWith(day)
}

function searchFilters(params: URLSearchParams) {
  const allowed = new Set(['page', 'size', 'q', 'from', 'to'])
  for (const key of params.keys()) if (!allowed.delete(key)) return null
  const page = params.get('page') ?? '0', size = params.get('size') ?? '8'
  if (!/^\d+$/.test(page) || Number(page) > 2147483647 ||
      !/^\d+$/.test(size) || Number(size) < 1 || Number(size) > 20) return null
  const q = params.get('q')?.trim() ?? ''
  if (q.length > 100 || /[\p{Cc}\p{Cs}]/u.test(q)) return null
  const from = params.get('from'), to = params.get('to')
  if ((from !== null && !validDay(from)) || (to !== null && !validDay(to)) || (from && to && from > to)) return null
  return { page: Number(page), size: Number(size), q, from, to }
}

async function search(db: AnnouncementPreviewDb, filters: NonNullable<ReturnType<typeof searchFilters>>) {
  const { page, size, q, from, to } = filters
  const values: (string | number)[] = []
  let where = visible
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
  // One D1 read returns a consistent count even if the requested page is empty.
  const { results } = await db.prepare(`
    WITH matches AS (SELECT announcement_id, title, published_at${where}),
         page AS (${summary} FROM matches${newest} LIMIT ? OFFSET ?)
    SELECT page.*, totals.totalElements
    FROM (SELECT count(*) AS totalElements FROM matches) totals LEFT JOIN page ON 1
    ORDER BY page.publishedAt DESC, page.id DESC
  `).bind(...values, size, page * size).all()
  const rows = results as { id: number | null; title: string; publishedAt: string; totalElements: number }[]
  const totalElements = rows[0].totalElements
  const items = rows.flatMap(({ id, title, publishedAt }) => id === null ? [] : [{ id, title, publishedAt }])
  return { items, page, size, totalElements, totalPages: Math.ceil(totalElements / size) }
}

// The public preview only reads published notices in its own store. Admin writes
// and the production site use the Spring API and its MySQL migrations.
export async function previewAnnouncements(request: Request, indexable: string | undefined,
  connect: () => Promise<AnnouncementPreviewDb | undefined>) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' }
  const missing = () => new Response(null, { status: 404, headers })
  const url = new URL(request.url)
  const path = /^\/api\/v1\/announcements(?:\/(search|[1-9]\d*))?$/.exec(url.pathname)
  if (indexable !== 'false' || url.origin !== 'https://preview.geupddong.com' ||
      request.method !== 'GET' || !path || (path[1] && path[1] !== 'search' && url.search)) return missing()
  if (!path[1] && url.search && !/^\?size=/.test(url.search)) return missing()
  if (!path[1] && url.search && !/^\?size=([1-9]|1\d|20)$/.test(url.search)) return new Response(null, { status: 400, headers })
  const filters = path[1] === 'search' ? searchFilters(url.searchParams) : undefined
  if (filters === null) return new Response(null, { status: 400, headers })
  const id = path[1] && !filters ? Number(path[1]) : null
  if (id !== null && !Number.isSafeInteger(id)) return missing()
  try {
    const db = await connect()
    if (!db) return missing()
    if (filters) return Response.json(await search(db, filters), { headers })
    const { results } = id === null
      ? await db.prepare(summary + visible + newest + ' LIMIT ?').bind(Number(url.searchParams.get('size') ?? 20)).all()
      : await db.prepare(summary + ', content' + visible + ' AND announcement_id = ?').bind(id).all()
    if (id !== null && !results.length) return missing()
    return Response.json(id === null ? results : results[0], { headers })
  } catch {
    return new Response(null, { status: 503, headers })
  }
}
