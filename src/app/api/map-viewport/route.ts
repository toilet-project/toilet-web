import { getMapCellBucket } from '../../../server/mapCellCache.ts'
import { parseMapViewportInput, readMapViewport } from '../../../server/mapViewport.ts'

export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' }
const MAX_BODY_BYTES = 100_000

async function readBoundedJson(request: Request): Promise<unknown> {
  const reader = request.body?.getReader()
  if (!reader) throw new Error('Empty body')
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let bytes = 0
  let text = ''
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > MAX_BODY_BYTES) { await reader.cancel(); throw new Error('Body too large') }
      text += decoder.decode(chunk.value, { stream: true })
    }
    return JSON.parse(text + decoder.decode())
  } finally { reader.releaseLock() }
}

export async function POST(request: Request) {
  if (process.env.MAP_FILTERS_ENABLED !== 'true') return Response.json({ error: 'Disabled' }, { status: 404, headers })
  const origin = request.headers.get('Origin')
  if ((origin !== null && origin !== new URL(request.url).origin) || request.headers.get('Sec-Fetch-Site') === 'cross-site')
    return Response.json({ error: 'Invalid origin' }, { status: 403, headers })
  const length = request.headers.get('Content-Length')
  if (request.headers.get('Content-Type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json'
    || (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES)))
    return Response.json({ error: 'Invalid request' }, { status: 400, headers })
  let input
  try { input = parseMapViewportInput(await readBoundedJson(request)) } catch { input = null }
  if (!input) return Response.json({ error: 'Unsupported viewport or groups' }, { status: 400, headers })
  try {
    const bucket = await getMapCellBucket()
    if (!bucket) return Response.json({ error: 'Unavailable' }, { status: 503, headers })
    let reads = 0
    const started = performance.now()
    const result = await readMapViewport({
      get(key) { reads++; return bucket.get(key) },
      put: (key, value, options) => bucket.put(key, value, options),
    }, input)
    return Response.json(result.response, { headers: { ...headers,
      ...(process.env.SITE_INDEXABLE === 'false' ? {
        'X-Map-Storage-Reads': String(reads),
        'Server-Timing': `viewport;dur=${Math.round(performance.now() - started)}`,
      } : {}),
      'X-Map-Cells': String(input.cells.length), 'X-Map-Filter-Cache': result.source,
      'X-Map-Origin-Reads': String(result.originReads) } })
  } catch {
    // Errors must never expose coordinates, liked IDs or source payloads.
    console.error('Map viewport temporarily unavailable')
    return Response.json({ error: 'Map temporarily unavailable' }, { status: 503, headers })
  }
}
