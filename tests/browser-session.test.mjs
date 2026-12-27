import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createBrowserSession } from '../src/lib/browserSession.ts'

const first = { userId: '1', displayName: '검수회원' }
const second = { userId: '2', displayName: '다른회원' }

test('route mounts share one profile and one notification count, including requests in flight', async () => {
  let now = 0, profiles = 0, counts = 0
  const session = createBrowserSession(() => now)
  const read = () => session.read(async () => { profiles++; return first })
  const count = () => session.count('1', async () => ++counts)
  assert.equal(session.profile(), undefined)
  await Promise.all([read(), read(), read()])
  await Promise.all([count(), count()])
  now = 59000
  await read()
  await count()
  assert.deepEqual([profiles, counts, session.unread(), session.remaining()], [1, 1, 1, 1000])
  now = 60000
  await read()
  await count()
  assert.deepEqual([profiles, counts, session.unread()], [2, 2, 2])
  await session.read(async () => { profiles++; return first }, true)
  assert.equal(profiles, 3)
  await session.count('1', async () => 0, true)
  assert.equal(session.unread(), 0)
})

test('stale results cannot restore a signed-out user or a previous user’s unread count', async () => {
  for (const next of [null, second]) {
    const session = createBrowserSession()
    session.set(first)
    await session.count('1', async () => 7)
    const profile = session.read(async () => first, true)
    const count = session.count('1', async () => 9, true)
    session.set(next)
    await assert.rejects(profile, { name: 'AbortError' })
    await count
    assert.equal(session.profile(), next)
    assert.equal(session.unread(), 0)
    await session.count('1', assert.fail)
    if (next) {
      await session.count('2', async () => 3)
      assert.equal(session.unread(), 3)
    }
  }
})

test('only the newest notification read can update the counter, even after re-login', async () => {
  const session = createBrowserSession()
  session.set(first)
  const pending = Promise.withResolvers()
  const stale = session.count('1', () => pending.promise)
  await session.count('1', async () => 2, true)
  pending.resolve(8)
  await stale
  assert.equal(session.unread(), 2)
  const late = session.count('1', async () => { throw new Error('expired') }, true)
  session.set(null)
  session.set(first)
  await late
  assert.equal(session.unread(), 0)
})

test('temporary failures retry on the next visit, while guests and profile changes are respected', async () => {
  const session = createBrowserSession()
  await assert.rejects(session.read(async () => { throw new Error('offline') }))
  assert.equal(session.profile(), null)
  await session.read(async () => first)
  const edited = { ...first, displayName: '수정회원' }
  const late = session.read(async () => first, true)
  session.set(edited, false)
  await assert.rejects(late, { name: 'AbortError' })
  assert.equal(await session.read(assert.fail), edited)
  session.expire()
  await session.read(async () => null)
  assert.equal(await session.read(assert.fail), null)
})
