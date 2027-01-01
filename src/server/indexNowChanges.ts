import type { ToiletMapItemResponse } from '../api/toilets.ts'
import { SUPPORTED_LOCALES } from '../i18n/locale.ts'
import { localizedPublicPath } from '../i18n/routes.ts'
import { allDistricts, getDistrict, localizedRegionPath } from '../lib/regions.ts'
import { indexNowExtendedEnabled, isIndexNowStaticPath } from './indexNow.ts'
import { indexNowContent } from './indexNowContent.ts'
import { directoryHashes } from './indexNowDelivery.ts'
import { indexNowDigest } from './indexNowLifecycle.ts'
import { createIndexNowOutbox, type IndexNowOutboxBucket } from './indexNowOutbox.ts'

const PREFIX = 'indexnow/changes/v1/'
const QUEUE = PREFIX + 'pending.json'
const codes = new Set(allDistricts().map(district => district.code))
const digest = /^[a-f0-9]{64}$/
type Hashes = Record<string, string>
type Baseline = { version: string; hashes: Hashes; initialPaths?: string[] }
type Pending = { version: string; items: string[] }
export type IndexNowObservation = { checked: number; failed: number; changed: number; pending: number | null }
function checkVersion(value: unknown) {
  if (typeof value !== 'string' || !/^[a-f0-9-]{36}$/.test(value)) throw new Error('Invalid IndexNow version')
}
type ReadDistrict = (code: string) => Promise<ToiletMapItemResponse[]>

function pathsForDistrict(code: string, hashes: Hashes) {
  const district = getDistrict(code.slice(0, 2), code)
  if (!district) throw new Error('Unknown comparison district')
  return Object.fromEntries(SUPPORTED_LOCALES.map(locale => [
    localizedPublicPath(localizedRegionPath(locale, district.provinceCode, code), locale)!, hashes[locale],
  ]))
}

function checkHashes(hashes: Hashes, scope: string) {
  if (!hashes || typeof hashes !== 'object' || Array.isArray(hashes)) throw new Error('Invalid IndexNow comparison')
  const keys = Object.keys(hashes)
  const expected = scope === 'static' ? null : pathsForDistrict(scope, {})
  if (!keys.length || keys.length > 200 || (expected && keys.length !== SUPPORTED_LOCALES.length)
    || keys.some(path => !(expected ? Object.hasOwn(expected, path) : isIndexNowStaticPath(path))
      || typeof hashes[path] !== 'string' || !digest.test(hashes[path])))
    throw new Error('Invalid IndexNow comparison')
}

// Invoked only by the authenticated producer (mark) and the leased dispatcher (compare).
// No private paths, facility IDs, query strings or actual directory rows in these objects.
export function createIndexNowChanges(bucket: IndexNowOutboxBucket, now = Date.now) {
  const outbox = createIndexNowOutbox(bucket, now)
  async function compare(scope: string, current: Hashes, fallback?: Hashes) {
    checkHashes(current, scope)
    const key = PREFIX + scope + '.json'
    const stored = await bucket.get(key)
    const baseline = stored ? await stored.json<Baseline>() : null
    if (stored) checkVersion(baseline?.version)
    const previous = baseline ? baseline.hashes : fallback
    if (stored && !previous) throw new Error('Missing IndexNow baseline')
    if (previous) checkHashes(previous, scope)
    const paths = Object.keys(current).sort()
    // A sweep can seed a district while its earlier intent is waiting for a retry.
    // Accept delayed before-images only for languages still on that first observation.
    const initial = baseline?.initialPaths ?? (!previous && scope !== 'static' ? paths : [])
    if (!Array.isArray(initial) || initial.length > SUPPORTED_LOCALES.length
      || initial.some(path => scope === 'static' || !Object.hasOwn(current, path)))
      throw new Error('Invalid IndexNow initial paths')
    if (fallback && initial.length) checkHashes(fallback, scope)
    const changed = previous ? paths.filter(path => previous[path] && (previous[path] !== current[path]
      || (fallback && initial.includes(path) && fallback[path] !== current[path]))) : []
    if (!changed.length && baseline && paths.length === Object.keys(baseline.hashes).length
      && paths.every(path => Object.hasOwn(baseline.hashes, path))) return 0
    if (changed.length) {
      const identity = [scope, baseline?.version ?? previous, current]
      const transition = await indexNowDigest(JSON.stringify(initial.length ? [...identity, changed] : identity))
      for (let i = 0; i < changed.length; i += 100)
        await outbox.enqueue('content:' + transition + ':' + i, changed.slice(i, i + 100), true)
    }
    // A retry after failure reuses the same outbox key. Never advance before enqueue succeeds.
    const remaining = initial.filter(path => !changed.includes(path))
    const next: Baseline = { version: crypto.randomUUID(), hashes: current }
    if (remaining.length) next.initialPaths = remaining
    if (!await bucket.put(key, JSON.stringify(next), {
      onlyIf: stored ? { etagMatches: stored.etag } : { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: 'application/json' },
    })) throw new Error('IndexNow comparison contention')
    return changed.length
  }

  async function pending() {
    const stored = await bucket.get(QUEUE)
    const pending = stored ? await stored.json<Pending>() : null
    if (stored) checkVersion(pending?.version)
    const items = stored ? pending?.items : [...codes]
    if (!Array.isArray(items) || items.length > codes.size || items.some(code => !codes.has(code))
      || new Set(items).size !== items.length) throw new Error('Invalid IndexNow pending districts')
    return { items, etag: stored?.etag }
  }
  async function save(items: string[], etag?: string) {
    return bucket.put(QUEUE, JSON.stringify({ version: crypto.randomUUID(), items }), {
      onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
      httpMetadata: { contentType: 'application/json' },
    })
  }

  async function district(code: string, before: Hashes | null, load: ReadDistrict) {
    if (!indexNowExtendedEnabled() || !codes.has(code)) throw new Error('District comparison unavailable')
    const hashes = await directoryHashes(await load(code), code)
    return compare(code, pathsForDistrict(code, hashes), before ? pathsForDistrict(code, before) : undefined)
  }

  return {
    district,
    async mark(affected: readonly string[] | null) {
      if (!indexNowExtendedEnabled()) return
      const requested = affected ?? [...codes]
      if (requested.some(code => !codes.has(code))) throw new Error('Unknown comparison district')
      // Always rotate the ETag. A concurrent scan must not clear a newly marked district.
      for (let attempt = 0; attempt < 4; attempt++) {
        const { items, etag } = await pending()
        if (await save([...new Set([...items, ...requested])], etag)) return
      }
      throw new Error('IndexNow district contention')
    },
    async observe(load: ReadDistrict, proceed: () => boolean,
      pages: Hashes = indexNowContent): Promise<void | IndexNowObservation> {
      if (!indexNowExtendedEnabled() || !proceed()) return
      const changed = await compare('static', pages)
      const summary: IndexNowObservation = { changed, checked: 0, failed: 0, pending: null }
      if (!proceed()) return summary
      const { items, etag } = await pending()
      if (!items.length || !proceed()) return { ...summary, pending: items.length }
      // One bounded wave. Move failures to the end so a single broken source cannot starve the rest.
      const wave = items.slice(0, 2)
      const results = await Promise.allSettled(wave.map(code => district(code, null, load)))
      const failed = wave.filter((_, i) => results[i].status === 'rejected')
      const next = [...items.slice(wave.length), ...failed]
      const committed = await save(next, etag)
      for (const result of results) if (result.status === 'fulfilled') summary.changed += result.value
      return { ...summary, checked: wave.length, failed: failed.length, pending: committed ? next.length : null }
    },
  }
}
