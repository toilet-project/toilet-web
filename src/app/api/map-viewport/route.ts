import { canBatchMapCells, fetchMapCellBatch } from '../../../server/mapCellBatch.ts'
import { fetchMapCellOrigin, getMapCellBucket } from '../../../server/mapCellCache.ts'
import { withMapSourceMemo } from '../../../server/mapSourceMemo.ts'
import { parseMapViewportInput, readMapViewport } from '../../../server/mapViewport.ts'

export const runtime = 'nodejs'
const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex, nofollow' }
const MAX_BODY_BYTES = 100_000

// Overlapping operations: report maxima, never a sum or a location-specific label.
function previewTimings() {
  const started = performance.now()
  const peaks = { read: 0, write: 0, origin: 0 }
  let reads = 0, writes = 0, reused = 0
  return {
    reused() { reused++ },
    async measure<T>(kind: keyof typeof peaks, action: () => Promise<T>) {
      if (kind === 'read') reads++
      if (kind === 'write') writes++
      const start = performance.now()
      const value = await action()
      peaks[kind] = Math.max(peaks[kind], Math.round(performance.now() - start))
      return value
    },
    headers() {
      return {
        'X-Map-Storage-Reads': String(reads),
        'X-Map-Storage-Writes': String(writes),
        'X-Map-Reused-Cells': String(reused),
        'Server-Timing': [
          `viewport;dur=${Math.round(performance.now() - started)}`,
          `read-max;dur=${peaks.read}`, `write-max;dur=${peaks.write}`, `origin-max;dur=${peaks.origin}`,
        ].join(', '),
      }
    },
  }
}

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
    const binding = await getMapCellBucket()
    if (!binding) return Response.json({ error: 'Unavailable' }, { status: 503, headers })
    const timing = process.env.SITE_INDEXABLE === 'false' ? previewTimings() : null
    const bucket = withMapSourceMemo(binding, Date.now, timing?.reused)
    // The general list API returns translated addresses. Keep compact single
    // cells until each smaller batch endpoint is available independently.
    const pointsOnly = process.env.MAP_CELL_POINTS_ENABLED === 'true' && !input.includeList
      && !input.groups && input.likedIds === undefined && canBatchMapCells(input.cells, true)
    const allowBatch = pointsOnly || process.env.MAP_CELL_BATCH_NAMES_ENABLED === 'true'
    const options = {
      pointsOnly,
      fetchBatch: !allowBatch ? undefined : timing
        ? (...args: Parameters<typeof fetchMapCellBatch>) => timing.measure('origin', () => fetchMapCellBatch(...args))
        : fetchMapCellBatch,
    }
    const result = timing ? await readMapViewport({
      get: key => timing.measure('read', () => bucket.get(key)),
      put: (key, value, options) => timing.measure('write', () => bucket.put(key, value, options)),
    }, input, cell => timing.measure('origin', () => fetchMapCellOrigin(cell)), options) : await readMapViewport(bucket, input, undefined, options)
    return Response.json(result.response, { headers: { ...headers,
      ...timing?.headers(),
      'X-Map-Cells': String(input.cells.length), 'X-Map-Filter-Cache': result.source,
      'X-Map-Origin-Reads': String(result.originReads) } })
  } catch {
    // Errors must never expose coordinates, liked IDs or source payloads.
    console.error('Map viewport temporarily unavailable')
    return Response.json({ error: 'Map temporarily unavailable' }, { status: 503, headers })
  }
}
