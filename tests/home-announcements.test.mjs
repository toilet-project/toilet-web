import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { adjacentNotice, announcementDate, announcementQuery, decodeAnnouncement, decodeAnnouncementPage, decodeAnnouncements } from '../src/lib/announcements.ts'
import { previewAnnouncements } from '../src/server/previewAnnouncements.ts'

const path = 'https://preview.geupddong.com/api/v1/announcements'
const item = { id: 3, title: '공지', publishedAt: '2026-12-28T14:15:00+09:00' }

test('announcement cards and details use the date in Korea even across a year boundary', () => {
  assert.equal(announcementDate('2026-12-31T14:59:59Z'), '2026.12.31')
  assert.equal(announcementDate('2026-12-31T15:00:00Z'), '2027.01.01')
})

test('announcement pages preserve post numbers, newest releases and literal filter text', () => {
  const filters = { q: '  알림 & 공지+  ', from: '2026-12-28', to: '' }
  const params = new URLSearchParams(announcementQuery(filters, 1))
  assert.deepEqual(Object.fromEntries(params), { page: '1', size: '8', q: '알림 & 공지+', from: '2026-12-28' })
  const payload = { page: 1, size: 8, totalElements: 11, totalPages: 2, items: [
    { ...item, id: 25, publishedAt: '2026-12-27T23:59:59+09:00' }, item, { ...item, id: 7 },
  ] }
  assert.deepEqual(decodeAnnouncementPage(payload, 1).items.map(row => row.id), [7, 3, 25])
  assert.throws(() => decodeAnnouncementPage(payload, 0))
  assert.throws(() => decodeAnnouncementPage({ ...payload, totalPages: 5 }, 1))
  assert.throws(() => decodeAnnouncementPage({ ...payload, items: Array(9).fill(item) }, 1))
})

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
    [path + '/0', 'false'], [path + '/1/a', 'false'], [path + '?hidden=1', 'false'], [path + '/1?q=test', 'false'],
    [path + '/search', 'true'], [path + '/search', 'false', 'POST'], [path + '/search/1', 'false']]) {
    const res = await previewAnnouncements(new Request(url, { method }), mode, async () => { connections++ })
    assert.equal(res.status, 404)
  }
  assert.equal(connections, 0)
})

async function previewDatabase(t) {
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
  return { db, get }
}

test('preview seed is repeatable and unpublished notices stay hidden on all endpoints', async t => {
  const { db, get } = await previewDatabase(t)
  const res = await get()
  assert.match(res.headers.get('cache-control'), /no-store/)
  const list = await res.json()
  assert.equal(list.length, 1)
  assert.equal(list[0].title, '[업데이트]26.12.28 신규 기능 추가')
  assert.deepEqual(decodeAnnouncements(list), list)
  assert.equal('content' in list[0], false)
  const detail = decodeAnnouncement(await (await get('/1')).json(), 1)
  assert.match(detail.content, /직접 설정/)
  db.exec("UPDATE announcement SET visible=0")
  assert.deepEqual(await (await get()).json(), [])
  assert.equal((await get('/1')).status, 404)
  const empty = { items: [], page: 0, size: 8, totalElements: 0, totalPages: 0 }
  assert.deepEqual(await (await get('/search')).json(), empty)
  db.exec("UPDATE announcement SET visible=1, published_at='2100-01-01T00:00:00Z'")
  assert.deepEqual(await (await get()).json(), [])
  assert.equal((await get('/1')).status, 404)
  assert.deepEqual(await (await get('/search?to=9999-12-31')).json(), empty)
})

test('search pages use publication time then ID, include totals beyond the last page and preserve the home limit', async t => {
  const { db, get } = await previewDatabase(t)
  db.exec('DELETE FROM announcement')
  const add = db.prepare("INSERT INTO announcement VALUES (?, ?, '본문', 1, ?)")
  for (let id = 1; id <= 21; id++) add.run(id, '공지 ' + id, '2024-10-13T10:00:00Z')
  add.run(22, '과거 공지', '2024-10-12T10:00:00Z')
  const list = await (await get()).json()
  assert.equal(list.length, 20)
  assert.deepEqual(await (await get('?size=4')).json(), list.slice(0, 4))
  for (const size of ['0', '21', '-1', '2&size=3', '', '4&extra=x']) {
    assert.equal((await get('?size=' + size)).status, 400)
  }
  const response = await get('/search')
  assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control'), /no-store/)
  assert.deepEqual(await response.json(), { items: list.slice(0, 8), page: 0, size: 8, totalElements: 22, totalPages: 3 })
  const last = await (await get('/search?page=01&size=20')).json()
  assert.deepEqual(last.items.map(entry => entry.id), [1, 22])
  assert.deepEqual(decodeAnnouncements(last.items), last.items)
  assert.deepEqual(await (await get('/search?page=2147483647&size=20')).json(),
    { items: [], page: 2147483647, size: 20, totalElements: 22, totalPages: 2 })
})

test('search uses literal title or content and includes both KST boundary days', async t => {
  const { db, get } = await previewDatabase(t)
  db.exec(`
    DELETE FROM announcement;
    INSERT INTO announcement VALUES
      (1, '안내', '일반', 1, '2024-02-28T14:59:59Z'),
      (2, '안내 100%', '정상', 1, '2024-02-28T15:00:00Z'),
      (3, '안내', 'A_B 업데이트', 1, '2024-02-29T14:59:59Z'),
      (4, '다음날', 'AAB 안녕', 1, '2024-02-29T15:00:00Z'),
      (5, '안내', 'A_B 비공개', 0, '2024-02-29T14:59:59Z'),
      (6, '안내', 'A_B 예약', 1, '2100-01-01T00:00:00Z');
  `)
  async function ids(params) {
    const result = await (await get('/search?' + new URLSearchParams(params))).json()
    assert.equal(result.totalElements, result.items.length)
    return result.items.map(item => item.id)
  }
  assert.deepEqual(await ids({ from: '2024-02-29', to: '2024-02-29' }), [3, 2])
  assert.deepEqual(await ids({ from: '2024-02-29', q: '  안내 ' }), [3, 2])
  assert.deepEqual(await ids({ to: '2024-02-28' }), [1])
  assert.deepEqual(await ids({ q: '업데이트' }), [3])
  assert.deepEqual(await ids({ q: 'a_b' }), [3])
  assert.deepEqual(await ids({ q: ' % ' }), [2])
  assert.deepEqual(await ids({ q: "' OR 1=1 --" }), [])
  assert.deepEqual(await ids({ q: ' '.repeat(2), from: '1000-01-01', to: '9999-12-31' }), [4, 3, 2, 1])
  assert.deepEqual(await ids({ q: '가'.repeat(100) }), [])
})

test('invalid announcement filters fail before opening the preview store', async () => {
  let connections = 0
  for (const query of ['unknown=x', 'q=a&q=b', 'size=0', 'size=21', 'size=', 'page=-1', 'page=1.2',
    'page=2147483648', 'from=0999-12-31', 'to=2023-02-29', 'from=2024-04-31', 'from=2024-5-6', 'to=',
    'from=2025-12-31&to=2025-12-30', 'q=a%00b', 'q=' + '가'.repeat(101)]) {
    const res = await previewAnnouncements(new Request(path + '/search?' + query), 'false', async () => { connections++ })
    assert.equal(res.status, 400, query)
  }
  assert.equal(connections, 0)
})

test('notice navigation uses the displayed order even with gaps and crosses pages only on demand', () => {
  const items = [31, 9, 4].map(id => ({ ...item, id }))
  const result = { items, totalPages: 3 }
  assert.deepEqual(adjacentNotice(result, 0, 31, 'older'), { page: 0, item: items[1] })
  assert.deepEqual(adjacentNotice(result, 0, 9, 'newer'), { page: 0, item: items[0] })
  assert.deepEqual(adjacentNotice(result, 0, 4, 'older'), { page: 1, edge: 'first' })
  assert.deepEqual(adjacentNotice(result, 1, 31, 'newer'), { page: 0, edge: 'last' })
  assert.equal(adjacentNotice(result, 0, 31, 'newer'), null)
  assert.equal(adjacentNotice(result, 2, 4, 'older'), null)
  assert.equal(adjacentNotice(result, 0, 6, 'older'), null)
  assert.equal(adjacentNotice(undefined, 0, 31, 'older'), null)
})
