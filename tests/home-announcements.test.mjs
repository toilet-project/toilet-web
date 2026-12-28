import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { decodeAnnouncement, decodeAnnouncements } from '../src/lib/announcements.ts'
import { previewAnnouncements } from '../src/server/previewAnnouncements.ts'

const path = 'https://preview.geupddong.com/api/v1/announcements'
const item = { id: 3, title: '공지', publishedAt: '2026-12-28T14:15:00+09:00' }

test('announcement summaries are compact and detail belongs to the requested item', () => {
  const full = { ...item, content: '첫 문장\n다음 문장' }
  assert.deepEqual(decodeAnnouncements([full]), [item])
  assert.deepEqual(decodeAnnouncement(full, 3), full)
  assert.throws(() => decodeAnnouncement(item, 3))
  assert.throws(() => decodeAnnouncement(full, 4))
  for (const invalid of [{ id: 0 }, { title: ' ' }, { publishedAt: 'abc' }]) {
    assert.throws(() => decodeAnnouncements([{ ...item, ...invalid }]))
  }
  assert.throws(() => decodeAnnouncements(Array(21).fill(item)))
})

test('preview announcements never connect on another origin, production, writes or invalid paths', async () => {
  let connections = 0
  for (const [url, mode, method] of [[path, 'true'], [path.replace('preview.', ''), 'false'], [path, 'false', 'POST'],
    [path + '/0', 'false'], [path + '/1/a', 'false'], [path + '?hidden=1', 'false']]) {
    const res = await previewAnnouncements(new Request(url, { method }), mode, async () => { connections++ })
    assert.equal(res.status, 404)
  }
  assert.equal(connections, 0)
})

test('preview seed is repeatable and unpublished notices stay hidden on both endpoints', async t => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const sql = await readFile(new URL('../scripts/preview-announcements.sql', import.meta.url), 'utf8')
  db.exec(sql)
  db.exec(sql)
  const get = (suffix = '') => previewAnnouncements(new Request(path + suffix), 'false', async () => ({
    prepare(sql) {
      const statement = db.prepare(sql)
      const withArgs = (...args) => ({ all: () => ({ results: statement.all(...args) }) })
      return { ...withArgs(), bind: withArgs }
    },
  }))
  const res = await get()
  assert.match(res.headers.get('cache-control'), /no-store/)
  const list = await res.json()
  assert.equal(list.length, 1)
  assert.deepEqual(decodeAnnouncements(list), list)
  assert.equal('content' in list[0], false)
  const detail = decodeAnnouncement(await (await get('/1')).json(), 1)
  assert.match(detail.content, /직접 설정/)
  db.exec("UPDATE announcement SET visible=0")
  assert.deepEqual(await (await get()).json(), [])
  assert.equal((await get('/1')).status, 404)
  db.exec("UPDATE announcement SET visible=1, published_at='2100-01-01T00:00:00Z'")
  assert.deepEqual(await (await get()).json(), [])
  assert.equal((await get('/1')).status, 404)
})
