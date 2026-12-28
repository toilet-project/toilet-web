import { canBatchMapCells, fetchMapCellBatch, fetchPreviewRectangle } from './mapCellBatch.ts'
import { DEFAULT_MAP_API_ORIGIN, fetchMapCellOrigin } from './mapCellCache.ts'
import { withMapSourceMemo } from './mapSourceMemo.ts'
import { getMapPreview } from './mapPreview.ts'
import { pointCacheOptions } from './mapPointCache.ts'
import { parseMapViewportInput, readMapViewport } from './mapViewport.ts'
import type { R2BucketLike } from './sharedToiletCache'

type ViewportRuntime = {
  bucket?: R2BucketLike
  waitUntil?: (job: Promise<void>) => void
}

// The direct Worker path bypasses Next headers. Parity is checked against next.config.ts.
const headers = {
  'Cache-Control': 'private, no-store',
  'X-Robots-Tag': 'noindex, nofollow',
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=(), payment=(), usb=()',
}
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

export async function mapViewportResponse(request: Request, env: NodeJS.ProcessEnv,
  getRuntime: () => ViewportRuntime | Promise<ViewportRuntime>) {
  if (env.MAP_FILTERS_ENABLED !== 'true') return Response.json({ error: 'Disabled' }, { status: 404, headers })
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
    if (env.CACHE_RUNTIME !== 'workers') return Response.json({ error: 'Unavailable' }, { status: 503, headers })
    const { bucket: binding, waitUntil } = await getRuntime()
    if (!binding) return Response.json({ error: 'Unavailable' }, { status: 503, headers })
    const isPreview = env.SITE_INDEXABLE === 'false'
    const timing = isPreview ? previewTimings() : null
    const apiOrigin = env.TOILET_API_ORIGIN ?? DEFAULT_MAP_API_ORIGIN
    const fromOrigin = <T>(read: () => Promise<T>) => timing ? timing.measure('origin', read) : read()
    const bucket = withMapSourceMemo(binding, Date.now, timing?.reused)
    // Preview may use the public marker endpoint while the new API is staged.
    // Keep broad views, private requests and production behind their original gates.
    const preview = input.likedIds === undefined ? getMapPreview(request, env) : null
    const legacy = isPreview && env.MAP_PREVIEW_RECTANGLE_ENABLED === 'true' && input.cells.length <= 4
      && !preview && env.MAP_CELL_POINTS_ENABLED !== 'true'
      && new URL(request.url).origin === 'https://preview.geupddong.com'
    const pointsOnly = (legacy || preview !== null || env.MAP_CELL_POINTS_ENABLED === 'true') && !input.includeList
      && !input.groups && input.likedIds === undefined && canBatchMapCells(input.cells, true)
    const homeNames = legacy && pointsOnly && input.firstPage === 'nearby'
    const allowBatch = preview !== null || pointsOnly || env.MAP_CELL_BATCH_NAMES_ENABLED === 'true'
    let batchMode = 'none'
    let pointState = 'off'
    let remaining: number | undefined
    const pointCache = pointsOnly ? await pointCacheOptions((state, ttl) => {
      pointState = state
      remaining = ttl
    }, waitUntil, isPreview ? 'preview' : 'production') : undefined
    const options = {
      isPreview, pointsOnly, homeNames,
      pointCache: pointCache && { ...pointCache, homeNames },
      fetchBatch: !allowBatch ? undefined : (cells: typeof input.cells, points: boolean) => {
        if (points && legacy) {
          batchMode = homeNames ? 'nearby' : 'rectangle'
          return fromOrigin(() => fetchPreviewRectangle(cells, apiOrigin))
        }
        batchMode = points ? 'points' : 'names'
        return fromOrigin(() => fetchMapCellBatch(cells, points, preview ?? undefined, apiOrigin))
      },
    }
    const measured = timing ? {
      get: (key: string) => timing.measure('read', () => bucket.get(key)),
      put: (...args: Parameters<typeof bucket.put>) => timing.measure('write', () => bucket.put(...args)),
    } : bucket
    const single = (cell: typeof input.cells[number]) => fromOrigin(() => fetchMapCellOrigin(cell, apiOrigin))
    let result
    try {
      result = await readMapViewport(measured, input, single, options)
    } catch (error) {
      if ((!preview && !(legacy && pointsOnly)) || batchMode === 'none') throw error
      // A short-lived origin may go away before the binding expires. Leases
      // are released by the cell reader before retrying the existing path.
      batchMode = 'fallback'
      result = await readMapViewport(measured, input, single, { isPreview })
    }
    return Response.json(result.response, { headers: { ...headers,
      ...timing?.headers(),
      ...(timing ? { 'X-Map-Batch': batchMode, 'X-Map-Point-Cache': pointState } : {}),
      ...(remaining !== undefined && batchMode !== 'fallback' ? { 'X-Map-Point-Ttl-Ms': String(remaining) } : {}),
      'X-Map-Cells': String(input.cells.length), 'X-Map-Filter-Cache': result.source,
      'X-Map-Origin-Reads': String(result.originReads) } })
  } catch {
    // Errors must never expose coordinates, liked IDs or source payloads.
    console.error('Map viewport temporarily unavailable')
    return Response.json({ error: 'Map temporarily unavailable' }, { status: 503, headers })
  }
}
