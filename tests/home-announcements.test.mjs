import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { adjacentNotice, announcementDate, announcementQuery, decodeAnnouncement, decodeAnnouncementPage, decodeAnnouncements, noticeBlocks } from '../src/lib/announcements.ts'
import { previewAnnouncements } from '../src/server/previewAnnouncements.ts'

const path = 'https://preview.geupddong.com/api/v1/announcements'
const item = { id: 3, title: '공지', publishedAt: '2026-12-28T14:15:00+09:00' }

test('view order and filters survive decoding and paging', () => {
  const filters = { q: '업데이트', from: '2026-12-01', to: '2026-12-28', sort: 'views' }
  const params = new URLSearchParams(announcementQuery(filters, 1))
  assert.deepEqual(Object.fromEntries(params), { ...filters, page: '1', size: '8' })
  const items = [2, 1, 3].map(id => ({ ...item, id, viewCount: id === 3 ? 0 : 40 }))
  const page = { items, page: 0, size: 8, totalElements: 3, totalPages: 1 }
  assert.deepEqual(decodeAnnouncementPage(page, 0, 'views').items, items)
  assert.deepEqual(decodeAnnouncementPage(page, 0).items.map(post => post.id), [3, 2, 1])
  assert.throws(() => decodeAnnouncements([{ ...item, viewCount: -1 }]))
})

test('notice content accepts only headings and known local screenshots, keeping other markup literal', () => {
  const blocks = noticeBlocks('본문\n\n## 안내\n다음 줄\n\n![지도](/notices/home-20261228/nav.png)\n\n![사진](https://example.org/p.jpg)\n\n<script>텍스트</script>')
  assert.deepEqual(blocks.map(block => block.type), ['paragraph', 'heading', 'paragraph', 'screenshot', 'paragraph', 'paragraph'])
  assert.equal(noticeBlocks('![사진](/notices/home-20261228/unknown.png)')[0].type, 'paragraph')
  assert.equal(blocks[1].text, '안내')
  const full = { ...item, content: '공지 내용' }
  const image = { src: 'data:image/png;base64,iVBORw0KGgo=', alt: '설명' }
  assert.deepEqual(decodeAnnouncement({ ...full, image }, item.id).image, image)
  for (const src of ['https://example.com/p.png', 'data:image/svg+xml;base64,AAAA', image.src + 'x'.repeat(700000)]) {
    assert.deepEqual(decodeAnnouncement({ ...full, image: { ...image, src } }, item.id), full)
  }
})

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

test('preview announcements reject production, unsupported methods and invalid paths before opening D1', async () => {
  let connections = 0
  for (const [url, mode, method] of [[path, 'true'], [path.replace('preview.', ''), 'false'], [path, 'false', 'POST'],
    [path + '/0', 'false'], [path + '/1/a', 'false'], [path + '?hidden=1', 'false'], [path + '/1?q=test', 'false'],
    [path + '/search', 'true'], [path + '/search', 'false', 'POST'], [path + '/search/1', 'false'],
    [path + '/1/views', 'true', 'POST'], [path.replace('preview.', '') + '/1/views', 'false', 'POST'],
    [path + '/1/views', 'false'], [path + '/1/views?x', 'false', 'POST'], [path + '/search/views', 'false', 'POST'],
    [path + '/1', 'false', 'POST'], [path + '/1/views', 'false', 'PATCH'], [path + '/0/views', 'false', 'POST']]) {
    const res = await previewAnnouncements(new Request(url, { method }), mode, async () => { connections++ })
    assert.equal(res.status, 404)
  }
  assert.equal(connections, 0)
})

const viewHeaders = { origin: new URL(path).origin, 'content-type': 'application/json', 'sec-fetch-site': 'same-origin' }
const sessionId = '8f37063b-fac0-46de-8034-9311382480ce'

test('preview view counts require same-origin anonymous JSON and a bounded UUID payload before opening D1', async () => {
  let connections = 0
  const body = JSON.stringify({ sessionId })
  for (const [headers, payload, status] of [
    [{ 'content-type': 'application/json' }, body, 403],
    [{ ...viewHeaders, origin: 'https://example.org' }, body, 403],
    [{ ...viewHeaders, 'sec-fetch-site': 'cross-site' }, body, 403],
    [{ ...viewHeaders, cookie: 'test=1' }, body, 403],
    [{ ...viewHeaders, authorization: 'test' }, body, 403],
    [{ ...viewHeaders, 'content-type': 'text/plain' }, body, 415],
    [{ ...viewHeaders, 'content-length': '2048' }, body, 413],
    [viewHeaders, ' '.repeat(128) + body, 413],
    [viewHeaders, JSON.stringify({ sessionId, userId: 'unknown' }), 400],
    [viewHeaders, JSON.stringify({ sessionId: 'anything' }), 400],
    [viewHeaders, '{', 400], [viewHeaders, null, 400],
  ]) {
    const req = new Request(path + '/1/views', { method: 'POST', headers, body: payload })
    assert.equal((await previewAnnouncements(req, 'false', async () => { connections++ })).status, status)
  }
  assert.equal(connections, 0)
})

async function previewDatabase(t) {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const sql = await readFile(new URL('../scripts/preview-announcements.sql', import.meta.url), 'utf8')
  const translations = await readFile(new URL('../scripts/preview-announcement-locales.sql', import.meta.url), 'utf8')
  db.exec(sql)
  db.exec(sql)
  db.exec(translations)
  db.exec(translations)
  const handle = (suffix, init) => previewAnnouncements(new Request(path + suffix, init), 'false', async () => ({
    prepare(sql) {
      const statement = db.prepare(sql)
      const withArgs = (...args) => ({ all: () => ({ results: statement.all(...args) }) })
      return { ...withArgs(), bind: withArgs }
    },
    batch(statements) {
      db.exec('BEGIN')
      try {
        const results = statements.map(statement => statement.all())
        db.exec('COMMIT')
        return results
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
  }))
  const get = (suffix = '') => handle(suffix)
  const view = (id, key = sessionId) => handle('/' + id + '/views', {
    method: 'POST', headers: viewHeaders, body: JSON.stringify({ sessionId: key }),
  })
  return { db, get, view }
}

test('preview seed is repeatable and unpublished notices stay hidden on all endpoints', async t => {
  const { db, get, view } = await previewDatabase(t)
  const res = await get()
  assert.match(res.headers.get('cache-control'), /no-store/)
  const list = await res.json()
  assert.equal(list.length, 1)
  assert.equal(list[0].title, '[업데이트]26.12.29 신규 기능 추가')
  assert.equal(announcementDate(list[0].publishedAt), '2026.12.29')
  assert.equal((await (await get('/search?from=2026-12-29&to=2026-12-29')).json()).totalElements, 1)
  assert.equal((await (await get('/search?to=2026-12-28')).json()).totalElements, 0)
  assert.deepEqual(decodeAnnouncements(list), list)
  assert.equal('content' in list[0], false)
  const detail = decodeAnnouncement(await (await get('/1')).json(), 1)
  assert.equal(detail.viewCount, 0)
  assert.match(detail.content, /직접 설정/)
  const shots = noticeBlocks(detail.content).filter(block => block.type === 'screenshot')
  assert.equal(shots.length, 7)
  for (const shot of shots) {
    const png = await readFile(new URL('../public' + shot.src, import.meta.url))
    assert.equal(png.readUInt32BE(16), shot.width)
    assert.equal(png.readUInt32BE(20), shot.height)
  }
  db.exec("UPDATE announcement SET visible=0")
  assert.equal((await view(1)).status, 404)
  assert.deepEqual(await (await get()).json(), [])
  assert.equal((await get('/1')).status, 404)
  const empty = { items: [], page: 0, size: 8, totalElements: 0, totalPages: 0 }
  assert.deepEqual(await (await get('/search')).json(), empty)
  db.exec("UPDATE announcement SET visible=1, published_at='2100-01-01T00:00:00Z'")
  assert.equal((await view(1)).status, 404)
  assert.equal((await view(2)).status, 404)
  assert.deepEqual(db.prepare('SELECT * FROM announcement_views').all(), [])
  assert.deepEqual(db.prepare('SELECT * FROM announcement_view_sessions').all(), [])
  assert.deepEqual(await (await get()).json(), [])
  assert.equal((await get('/1')).status, 404)
  assert.deepEqual(await (await get('/search?to=9999-12-31')).json(), empty)
})

test('preview views retain totals across KST midnight and discard previous per-post digests on the next write', async t => {
  const { db, get, view } = await previewDatabase(t)
  const total = async () => (await (await get('/1')).json()).viewCount
  const sessions = () => db.prepare('SELECT * FROM announcement_view_sessions').all()
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2025-03-01T14:59:59Z') })
  const results = await Promise.all([view(1), view(1), view(1, sessionId.toUpperCase())])
  for (const res of results) {
    assert.equal(res.status, 204)
    assert.match(res.headers.get('cache-control'), /no-store/)
    assert.equal(await res.text(), '')
  }
  assert.equal(await total(), 1)
  const [prior] = sessions()
  assert.equal(prior.kst_day, '2025-03-01')
  assert.equal(prior.session_digest.includes(sessionId), false)
  t.mock.timers.tick(1000)
  db.exec('PRAGMA query_only=ON')
  assert.equal(await total(), 1)
  assert.equal((await get('/search?sort=views')).status, 200)
  assert.equal((await get('?size=4')).status, 200)
  assert.deepEqual(sessions(), [prior])
  db.exec('PRAGMA query_only=OFF')
  assert.equal((await view(1)).status, 204)
  assert.equal(await total(), 2)
  const current = sessions()
  assert.equal(current.length, 1)
  assert.equal(current[0].kst_day, '2025-03-02')
  assert.notEqual(current[0].session_digest, prior.session_digest)
})

test('preview counters and session writes roll back together on failure', async t => {
  const { db, get, view } = await previewDatabase(t)
  db.exec("CREATE TRIGGER fail_before_record BEFORE INSERT ON announcement_view_sessions BEGIN SELECT RAISE(ABORT, 'failed'); END")
  assert.equal((await view(1)).status, 503)
  assert.equal((await (await get('/1')).json()).viewCount, 0)
  db.exec('DROP TRIGGER fail_before_record')
  assert.equal((await view(1)).status, 204)
  assert.equal((await (await get('/1')).json()).viewCount, 1)
})

test('preview view sort precedes pagination and breaks ties by date then ID without changing the home order', async t => {
  const { db, get, view } = await previewDatabase(t)
  db.exec(`
    DELETE FROM announcement;
    INSERT INTO announcement VALUES
      (1, '공지', '테스트', 1, '2024-02-01T00:00:00Z'),
      (2, '공지', '테스트', 1, '2024-02-04T00:00:00Z'),
      (3, '공지', '테스트', 1, '2024-02-04T00:00:00Z'),
      (4, '공지', '테스트', 1, '2024-02-02T00:00:00Z'),
      (5, '점검', '테스트', 1, '2024-02-05T00:00:00Z');
  `)
  for (const id of [1, 2, 3, 4]) assert.equal((await view(id)).status, 204)
  assert.equal((await view(1, crypto.randomUUID())).status, 204)
  const sessions = db.prepare('SELECT session_digest FROM announcement_view_sessions').all()
  assert.equal(new Set(sessions.map(row => row.session_digest)).size, 5)
  const order = async suffix => (await (await get('/search' + suffix)).json()).items.map(row => [row.id, row.viewCount])
  assert.deepEqual(await order(''), [[5, 0], [3, 1], [2, 1], [4, 1], [1, 2]])
  assert.deepEqual(await order('?sort=views&size=2'), [[1, 2], [3, 1]])
  assert.deepEqual(await order('?sort=views&size=2&page=1'), [[2, 1], [4, 1]])
  assert.deepEqual(await order('?sort=views&from=2024-02-02&q=공지'), [[3, 1], [2, 1], [4, 1]])
  assert.deepEqual((await (await get('?size=4')).json()).map(item => item.id), [5, 3, 2, 4])
  db.exec('UPDATE announcement SET visible=0 WHERE announcement_id=1')
  assert.deepEqual(await order('?sort=views&size=2'), [[3, 1], [2, 1]])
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
  const items = list.slice(0, 8).map(item => ({ ...item, viewCount: 0 }))
  assert.deepEqual(await response.json(), { items, page: 0, size: 8, totalElements: 22, totalPages: 3 })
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

test('announcement list, article and search use the same translation with a Korean fallback', async t => {
  const { get, db } = await previewDatabase(t)
  const locales = ['ko', 'en', 'ja', 'zh-CN', 'zh-TW', 'zh-HK']
  const titles = new Set()
  for (const locale of locales) {
    const suffix = '?locale=' + locale
    const [item] = await (await get(suffix + '&size=4')).json()
    const detail = decodeAnnouncement(await (await get('/1' + suffix)).json(), 1)
    assert.equal(item.title, detail.title)
    titles.add(item.title)
    assert.equal(announcementDate(detail.publishedAt), '2026.12.29')
    if (locale === 'en') assert.equal(item.title, '[Update] Dec 29, 2026 · New features')
    if (locale === 'ja' || locale.startsWith('zh-')) assert.match(item.title, /2026年12月29日/)
    assert.equal(noticeBlocks(detail.content).filter(block => block.type === 'screenshot').length, 7)
    const query = '/search' + suffix + '&sort=views&q=' + encodeURIComponent(item.title)
    const result = await (await get(query)).json()
    assert.equal(result.totalElements, 1)
    assert.equal(result.items[0].title, item.title)
  }
  // The three Chinese editions share a heading, but have region-specific wording.
  assert.equal(titles.size, 4)
  assert.equal((await (await get('/search?locale=en&q=' + encodeURIComponent('신규 기능 추가'))).json()).totalElements, 0)
  db.exec("DELETE FROM announcement_translation WHERE locale='en'")
  assert.deepEqual(await (await get('/1?locale=en')).json(), await (await get('/1')).json())
  db.exec('UPDATE announcement SET visible=0')
  assert.equal((await get('/1?locale=ja')).status, 404)
  assert.deepEqual(await (await get('?locale=ja')).json(), [])
  assert.equal((await (await get('/search?locale=ja')).json()).totalElements, 0)
})

test('invalid announcement filters fail before opening the preview store', async () => {
  let connections = 0
  for (const query of ['unknown=x', 'locale=en&locale=ja', 'locale=fr', 'locale=', 'sort=title', 'sort=', 'sort=views&sort=views',
    'q=a&q=b', 'size=0', 'size=21', 'size=', 'page=-1', 'page=1.2',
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
