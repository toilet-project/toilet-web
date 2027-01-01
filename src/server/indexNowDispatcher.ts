import { createIndexNowDelivery } from './indexNowDelivery.ts'
import type { IndexNowIntent } from './indexNowDelivery.ts'
import { createIndexNowOutbox } from './indexNowOutbox.ts'
import type { IndexNowOutboxBucket, OutboxOutcome } from './indexNowOutbox.ts'
import { indexNowFailureInfo } from './indexNow.ts'
import { IndexNowRateLimitError } from './indexNowRateLimit.ts'
import type { IndexNowObservation } from './indexNowChanges.ts'

const CONTROL_KEY = 'indexnow/control/v1/dispatch.json'
// Keep five seconds for the HTTP timeout, and leave time for listing and claiming the outbox.
const DISPATCH_MS = 20_000
const INTENT_MS = 10_000
const OUTBOX_MS = DISPATCH_MS - 5_000
const INTERVAL_MS = 600_000
const MAX_JOBS = 10
type RunSummary = { at: number; elapsedMs: number; yielded: boolean; state: string;
  intentBudgetLimited?: boolean; outboxBudgetLimited?: boolean;
  outboxOutcome?: OutboxOutcome; submissionStatus?: number | null; batchUrlCount?: number;
  completed: number; received: number; deferred: number; blocked: number; compacted: number;
  intentScanned: number; outboxScanned: number; observedBlocked: number; staleStaged: number }
type Control = { schema: 1; leaseUntil: number; nextRunAt: number; intentCursor?: string; outboxCursor?: string; lastRun?: RunSummary
  batchLimit?: number; nextObservationAt?: number; observationOverdue?: boolean
  lastObservation?: { at: number; elapsedMs: number; state: 'failed' | 'observed' } & Partial<IndexNowObservation> }
type Options = {
  enabled: boolean; bucket: IndexNowOutboxBucket; check: () => Promise<void>
  resolve: (intent: IndexNowIntent) => Promise<string[]>
  observe?: (proceed: () => boolean) => Promise<void | IndexNowObservation>
  send: (paths: string[]) => Promise<{ submitted: number; status: number | null }>
  now?: () => number
}

export async function dispatchIndexNow(options: Options) {
  if (!options.enabled) return { state: 'disabled' }
  const now = options.now ?? Date.now, bucket = options.bucket
  const startedAt = now()
  // Fail closed on a damaged/unavailable control object. Its CAS lease also serializes different Worker instances.
  const object = await bucket.get(CONTROL_KEY)
  const control = object ? await object.json<Control>() : { schema: 1 as const, leaseUntil: 0, nextRunAt: 0 }
  if (!control || control.schema !== 1 || !Number.isSafeInteger(control.leaseUntil) || control.leaseUntil < 0
    || !Number.isSafeInteger(control.nextRunAt) || control.nextRunAt < 0
    || (control.nextObservationAt !== undefined && (!Number.isSafeInteger(control.nextObservationAt) || control.nextObservationAt < 0))
    || (control.observationOverdue !== undefined && typeof control.observationOverdue !== 'boolean')
    || (control.batchLimit !== undefined && (!Number.isInteger(control.batchLimit) || control.batchLimit < 1 || control.batchLimit > MAX_JOBS))
    || [control.intentCursor, control.outboxCursor].some(value => value !== undefined
      && (typeof value !== 'string' || value.length > 4096))) throw new Error('Invalid IndexNow dispatch control')
  const observeDue = !!options.observe && (control.nextObservationAt ?? 0) <= startedAt
  // Reserve one comparison tick if a slow dispatch crowded out the previous one.
  const sendDue = control.nextRunAt <= startedAt && !(observeDue && control.observationOverdue)
  if (control.leaseUntil > now() || (!sendDue && !observeDue)) return { state: 'waiting' }
  const active: Control = { ...control, leaseUntil: now() + 120_000,
    // A control written before adaptive batches can already be waiting on a 429.
    batchLimit: control.batchLimit ?? (control.lastRun?.submissionStatus === 429 ? 1 : MAX_JOBS) }
  if (sendDue) active.nextRunAt = now() + INTERVAL_MS
  const lease = await bucket.put(CONTROL_KEY, JSON.stringify(active), {
    onlyIf: object ? { etagMatches: object.etag } : { etagDoesNotMatch: '*' },
    httpMetadata: { contentType: 'application/json' },
  })
  if (!lease) return { state: 'busy' }
  async function release() {
    // A failed write keeps the lease until expiry. Never reset cursors on restart.
    const released = await bucket.put(CONTROL_KEY, JSON.stringify({ ...active, leaseUntil: 0 }), {
      onlyIf: { etagMatches: lease!.etag }, httpMetadata: { contentType: 'application/json' },
    })
    if (!released) throw new Error('IndexNow dispatch lease lost')
  }
  try {
    const delivery = sendDue ? await deliver(options, active, startedAt, now) : undefined
    // Never start origin work after rejection in the same tick. Later comparisons
    // only persist changes, without touching the sender, its cursors or its deadline.
    if (observeDue && options.observe) {
      // Use cron slots for comparisons only. Submission spacing stays strict.
      active.nextObservationAt = (Math.floor(startedAt / INTERVAL_MS) + 1) * INTERVAL_MS
      const proceed = () => now() - startedAt < INTENT_MS
      delete active.observationOverdue
      if ((!delivery || delivery.canObserve) && proceed()) {
        const at = now()
        try {
          const stats = await options.observe(proceed)
          active.lastObservation = { at, elapsedMs: Math.max(0, now() - at), state: 'observed', ...stats }
          if (delivery && stats && !stats.checked && stats.pending !== 0) active.observationOverdue = true
        } catch (error) {
          active.lastObservation = { at, elapsedMs: Math.max(0, now() - at), state: 'failed' }
          throw error
        }
      } else if (delivery) active.observationOverdue = true
    }
    return delivery?.result ?? { state: 'observed' }
  } finally {
    await release()
  }
}

async function deliver(options: Options, active: Control, startedAt: number, now: () => number) {
  const bucket = options.bucket
  const batchLimit = active.batchLimit ?? MAX_JOBS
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
        compactLimit: 2 - outboxCompacted, claimLimit: batchLimit,
        // Record the HTTP result even if saving individual receipts later fails.
        onBatch({ outcome, status, urlCount, retryAt }) {
          summary.outboxOutcome = outcome
          summary.submissionStatus = status
          summary.batchUrlCount = urlCount
          if (outcome === 'rate_limit' || status === 429) {
            active.batchLimit = 1
            deferUntil(retryAt)
          } else if (outcome === 'received') active.batchLimit = Math.min(MAX_JOBS, batchLimit * 2)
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
    result = { state: 'processed', yielded: !proceed(), sampled: true, ...summary }
  } catch (error) {
    const info = indexNowFailureInfo(error)
    if ('retryAt' in info) deferUntil(info.retryAt)
    if (info.reason === 'rate_limit') active.batchLimit = 1
    failure = { error, state: info.reason === 'rate_limit' ? 'cooldown' : 'failed' }
  }
  active.lastRun = { at: startedAt, elapsedMs: Math.max(0, now() - startedAt), yielded: !proceed(),
    state: failure?.state ?? 'processed', ...summary }
  if (failure) throw failure.error
  if (!result) throw new Error('IndexNow dispatch result unavailable')
  return { result, canObserve: summary.outboxOutcome === 'none' || summary.received > 0 }
}
