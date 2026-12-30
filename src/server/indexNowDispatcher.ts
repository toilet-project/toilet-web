import { createIndexNowDelivery } from './indexNowDelivery.ts'
import type { IndexNowIntent } from './indexNowDelivery.ts'
import { createIndexNowOutbox } from './indexNowOutbox.ts'
import type { IndexNowOutboxBucket, OutboxOutcome } from './indexNowOutbox.ts'
import { indexNowFailureInfo } from './indexNow.ts'
import { IndexNowRateLimitError } from './indexNowRateLimit.ts'

const CONTROL_KEY = 'indexnow/control/v1/dispatch.json'
// Keep five seconds for the HTTP timeout, and leave time for listing and claiming the outbox.
const DISPATCH_MS = 20_000
const INTENT_MS = 10_000
const OUTBOX_MS = DISPATCH_MS - 5_000
type RunSummary = { at: number; elapsedMs: number; yielded: boolean; state: string;
  intentBudgetLimited?: boolean; outboxBudgetLimited?: boolean;
  outboxOutcome?: OutboxOutcome; submissionStatus?: number | null; batchUrlCount?: number;
  completed: number; received: number; deferred: number; blocked: number; compacted: number;
  intentScanned: number; outboxScanned: number; observedBlocked: number; staleStaged: number }
type Control = { schema: 1; leaseUntil: number; nextRunAt: number; intentCursor?: string; outboxCursor?: string; lastRun?: RunSummary }
export async function dispatchIndexNow(options: {
  enabled: boolean; bucket: IndexNowOutboxBucket; check: () => Promise<void>
  resolve: (intent: IndexNowIntent) => Promise<string[]>
  observe?: (proceed: () => boolean) => Promise<void>
  send: (paths: string[]) => Promise<{ submitted: number; status: number | null }>
  now?: () => number
}) {
  if (!options.enabled) return { state: 'disabled' }
  const now = options.now ?? Date.now, bucket = options.bucket
  const startedAt = now()
  // Fail closed on a damaged/unavailable control object. Its CAS lease also serializes different Worker instances.
  const object = await bucket.get(CONTROL_KEY)
  const control = object ? await object.json<Control>() : { schema: 1 as const, leaseUntil: 0, nextRunAt: 0 }
  if (!control || control.schema !== 1 || !Number.isSafeInteger(control.leaseUntil) || control.leaseUntil < 0
    || !Number.isSafeInteger(control.nextRunAt) || control.nextRunAt < 0
    || [control.intentCursor, control.outboxCursor].some(value => value !== undefined
      && (typeof value !== 'string' || value.length > 4096))) throw new Error('Invalid IndexNow dispatch control')
  if (control.leaseUntil > now() || control.nextRunAt > now()) return { state: 'waiting' }
  const active: Control = { ...control, leaseUntil: now() + 120_000, nextRunAt: now() + 600_000 }
  const lease = await bucket.put(CONTROL_KEY, JSON.stringify(active), {
    onlyIf: object ? { etagMatches: object.etag } : { etagDoesNotMatch: '*' },
    httpMetadata: { contentType: 'application/json' },
  })
  if (!lease) return { state: 'busy' }
  let failure: { error: unknown; state: 'failed' | 'cooldown' } | undefined
  function deferUntil(retryAt?: number) {
    if (typeof retryAt === 'number' && Number.isSafeInteger(retryAt) && retryAt <= 8_640_000_000_000_000)
      active.nextRunAt = Math.max(active.nextRunAt, retryAt)
  }
  const proceed = () => now() - startedAt < DISPATCH_MS
  const summary = { completed: 0, received: 0, deferred: 0, blocked: 0, compacted: 0,
    intentScanned: 0, outboxScanned: 0, observedBlocked: 0, staleStaged: 0,
    intentBudgetLimited: false, outboxBudgetLimited: false,
    outboxOutcome: 'none' as OutboxOutcome, submissionStatus: null as number | null, batchUrlCount: 0 }
  const canDrain = (reserveMs = 0) => {
    if (now() - startedAt + reserveMs < OUTBOX_MS) return true
    summary.outboxBudgetLimited = true
    return false
  }
  let result: ({ state: 'processed'; yielded: boolean; sampled: true } & typeof summary) | undefined
  try {
    await options.check()
    let attempted = 0, intentCompacted = 0, outboxCompacted = 0, queued = 0
    const queue = createIndexNowOutbox(bucket, now)
    let outboxAttempted = false
    async function drainPage() {
      const outbox = await queue.drain(options.send, { enabled: true, cursor: active.outboxCursor,
        limit: Math.min(10, 1000 - summary.outboxScanned), check: options.check, proceed: canDrain,
        compactLimit: 2 - outboxCompacted,
        // Record the HTTP result even if saving individual receipts later fails.
        onBatch({ outcome, status, urlCount, retryAt }) {
          summary.outboxOutcome = outcome
          summary.submissionStatus = status
          summary.batchUrlCount = urlCount
          if (outcome === 'rate_limit' || status === 429) deferUntil(retryAt)
        } })
      active.outboxCursor = outbox.cursor; outboxCompacted += outbox.compacted ?? 0
      summary.outboxScanned += outbox.scanned ?? 0; summary.received += outbox.received
      summary.deferred += outbox.deferred; summary.blocked += outbox.blocked
      summary.compacted += outbox.compacted ?? 0; summary.observedBlocked += outbox.observedBlocked ?? 0
      outboxAttempted = Boolean(outbox.attempted)
      return Boolean(outbox.cursor && outbox.scanned)
    }
    // Give existing work a turn even when a slow origin lookup overruns the soft budget.
    // Both passes share one submission attempt, scan limit, compaction limit and cursor.
    const moreOutbox = canDrain() && await drainPage()
    const delivery = createIndexNowDelivery(bucket, now)
    const canResolve = () => {
      if (now() - startedAt < (outboxAttempted ? DISPATCH_MS : INTENT_MS)) return true
      summary.intentBudgetLimited = true
      return false
    }
    // A rejected early submission can establish a shared cooldown. Do not begin new origin work then.
    while ((!outboxAttempted || summary.received > 0) && attempted < 10 && summary.intentScanned < 1000 && canResolve()) {
      const intents = await delivery.resolvePending(options.resolve, { cursor: active.intentCursor,
        check: options.check, proceed: canResolve, limit: Math.min(10 - attempted, 1000 - summary.intentScanned),
        compactLimit: 2 - intentCompacted })
      active.intentCursor = intents.cursor; attempted += intents.attempted; intentCompacted += intents.compacted
      summary.intentScanned += intents.scanned; summary.completed += intents.completed; queued += intents.queued
      summary.deferred += intents.deferred; summary.blocked += intents.blocked
      summary.compacted += intents.compacted; summary.observedBlocked += intents.observedBlocked
      summary.staleStaged += intents.staleStaged
      if (intents.sharedCooldownUntil) throw new IndexNowRateLimitError(intents.sharedCooldownUntil)
      if (!intents.cursor || !intents.scanned) break
    }
    if (!outboxAttempted && (moreOutbox || queued > 0)) {
      while (summary.outboxScanned < 1000 && canDrain()) {
        if (!await drainPage() || outboxAttempted) break
      }
    }
    // Secondary comparisons run after existing deliveries and never submit in this tick.
    // Reserve room for the bounded district lookup, persistence and control lease release.
    const canObserve = () => now() - startedAt < INTENT_MS
    if (options.observe && (!outboxAttempted || summary.received > 0) && canObserve())
      await options.observe(canObserve)
    result = { state: 'processed', yielded: !proceed(), sampled: true, ...summary }
  } catch (error) {
    const info = indexNowFailureInfo(error)
    if ('retryAt' in info) deferUntil(info.retryAt)
    failure = { error, state: info.reason === 'rate_limit' ? 'cooldown' : 'failed' }
  }
  active.lastRun = { at: startedAt, elapsedMs: Math.max(0, now() - startedAt), yielded: !proceed(),
    state: failure?.state ?? 'processed', ...summary }
  // A failed write keeps the lease until expiry; never erase or reset persisted cursors on restart.
  const released = await bucket.put(CONTROL_KEY, JSON.stringify({ ...active, leaseUntil: 0 }), {
    onlyIf: { etagMatches: lease.etag }, httpMetadata: { contentType: 'application/json' },
  })
  if (!released) throw new Error('IndexNow dispatch lease lost')
  if (failure) throw failure.error
  if (!result) throw new Error('IndexNow dispatch result unavailable')
  return result
}
