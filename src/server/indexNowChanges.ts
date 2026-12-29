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
type Baseline = { version: string; hashes: Hashes }
type Pending = { version: string; items: string[] }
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
    if (stored && previous && paths.length === Object.keys(previous).length
      && paths.every(path => current[path] === previous[path])) return 0
    // A first observation without a valid before-image establishes a baseline only.
    const changed = previous ? paths.filter(path => previous[path] && previous[path] !== current[path]) : []
    if (changed.length) {
      const transition = await indexNowDigest(JSON.stringify([scope, baseline?.version ?? previous, current]))
      for (let i = 0; i < changed.length; i += 100)
        await outbox.enqueue('content:' + transition + ':' + i, changed.slice(i, i + 100), true)
    }
    // A retry after failure reuses the same outbox key. Never advance before enqueue succeeds.
    if (!await bucket.put(key, JSON.stringify({ version: crypto.randomUUID(), hashes: current }), {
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
    async observe(load: ReadDistrict, proceed: () => boolean, check: () => Promise<void>,
      pages: Hashes = indexNowContent) {
      if (!indexNowExtendedEnabled() || !proceed()) return
      await check()
      const changed = await compare('static', pages)
      if (!proceed()) return
      const { items, etag } = await pending()
      if (!items.length || !proceed()) return
      await check()
      if (!proceed()) return
      // One bounded wave. Move failures to the end so a single broken source cannot starve the rest.
      const wave = items.slice(0, 2)
      const results = await Promise.allSettled(wave.map(code => district(code, null, load)))
      const failed = wave.filter((_, i) => results[i].status === 'rejected')
      const next = [...items.slice(wave.length), ...failed]
      const committed = await save(next, etag)
      console.info('IndexNow content comparison', { changed, checked: wave.length,
        failed: failed.length, pending: committed ? next.length : null })
    },
  }
}
