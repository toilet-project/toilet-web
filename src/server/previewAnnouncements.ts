type Statement = {
  bind(id: number): Statement
  all(): Promise<{ results: unknown[] }>
}
export type AnnouncementPreviewDb = { prepare(sql: string): Statement }

// The public preview only reads published notices in its own store. Admin writes
// and the production site use the Spring API and its MySQL migrations.
export async function previewAnnouncements(request: Request, indexable: string | undefined,
  connect: () => Promise<AnnouncementPreviewDb | undefined>) {
  const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' }
  const missing = () => new Response(null, { status: 404, headers })
  const url = new URL(request.url)
  const path = /^\/api\/v1\/announcements(?:\/([1-9]\d*))?$/.exec(url.pathname)
  if (indexable !== 'false' || url.origin !== 'https://preview.geupddong.com' ||
      request.method !== 'GET' || !path || url.search) return missing()
  const id = path[1] ? Number(path[1]) : null
  if (id !== null && !Number.isSafeInteger(id)) return missing()
  try {
    const db = await connect()
    if (!db) return missing()
    const visible = " FROM announcement WHERE visible = 1 AND published_at <= strftime('%Y-%m-%dT%H:%M:%SZ', 'now')"
    const summary = 'SELECT announcement_id AS id, title, published_at AS publishedAt'
    const { results } = id === null
      ? await db.prepare(summary + visible + ' ORDER BY published_at DESC, announcement_id DESC LIMIT 20').all()
      : await db.prepare(summary + ', content' + visible + ' AND announcement_id = ?').bind(id).all()
    if (id !== null && !results.length) return missing()
    return Response.json(id === null ? results : results[0], { headers })
  } catch {
    return new Response(null, { status: 503, headers })
  }
}
