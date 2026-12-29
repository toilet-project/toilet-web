import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)
const { build } = createRequire(require.resolve('wrangler/package.json'))('esbuild')

// Exercise the actual route and validators without a Next request or a live API.
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../src/app/sitemap.xml/route.ts', import.meta.url))],
  bundle: true, write: false, format: 'esm', platform: 'node', target: 'node24',
  define: { 'process.env.NEXT_PUBLIC_ENGLISH_UI_ENABLED': '"true"' },
  plugins: [{ name: 'request-context', setup(builder) {
    builder.onResolve({ filter: /^(server-only|next\/server)$/ }, ({ path }) => ({ path, namespace: 'test' }))
    builder.onLoad({ filter: /.*/, namespace: 'test' }, () => ({ contents: 'export async function connection() {}' }))
  } }],
})
const { GET } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'))

async function index(t, korean, translated) {
  t.mock.method(globalThis, 'fetch', async url => {
    const locale = new URL(url).searchParams.get('locale')
    return Response.json(locale ? translated : korean)
  })
  return GET()
}

test('an empty Korean catalog must not publish a partial sitemap even with translations', async t => {
  const response = await index(t, [], [0])
  assert.equal(response.status, 503)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.equal(response.headers.get('retry-after'), '60')
  assert.doesNotMatch(await response.text(), /<sitemapindex/)
})

test('shard zero remains valid without any translated facilities', async t => {
  const response = await index(t, [0], [])
  assert.equal(response.status, 200)
  assert.match(response.headers.get('cache-control'), /s-maxage=300/)
  const xml = await response.text()
  assert.match(xml, /\/pages-sitemap\.xml</)
  assert.match(xml, /\/sitemap-toilets-0\.xml</)
  assert.equal(xml.match(/<loc>/g).length, 2)
})

test('six shards in each language plus the pages sitemap form a complete index', async t => {
  const shards = [0, 1, 2, 3, 4, 5]
  const response = await index(t, shards, shards)
  assert.equal(response.status, 200)
  const urls = [...(await response.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1])
  assert.equal(urls.length, 37)
  assert.equal(new Set(urls).size, 37)
})

test('all six sitemap variants follow detail canonicals after moves or loss of coordinates', async t => {
  const { facilitySeoSignals } = await import('../src/i18n/facilitySeo.ts')
  const { SUPPORTED_LOCALES } = await import('../src/i18n/locale.ts')
  // Deliberately stale assignment, independent of the public facility snapshot.
  const fixture = await build({
    entryPoints: [fileURLToPath(new URL('../src/app/sitemaps/[file]/route.ts', import.meta.url))],
    bundle: true, write: false, format: 'esm', platform: 'node', target: 'node24',
    define: { 'process.env.NEXT_PUBLIC_ENGLISH_UI_ENABLED': '"true"' },
    plugins: [{ name: 'isolated-shard', setup(builder) {
      builder.onResolve({ filter: /^(server-only)$|toilet-(district-codes|boundary-overrides)\.json$/ },
        ({ path }) => ({ path, namespace: 'test' }))
      builder.onLoad({ filter: /.*/, namespace: 'test' }, ({ path }) => ({
        contents: path.endsWith('district-codes.json')
          ? 'export default { 900001: "11110", 900002: "11110", 900003: "11110", 900004: "11110" }'
          : 'export default {}',
      }))
    } }],
  })
  const { GET: shard } = await import('data:text/javascript;base64,' + Buffer.from(fixture.outputFiles[0].contents).toString('base64'))
  const translations = Object.fromEntries(SUPPORTED_LOCALES.filter(locale => locale !== 'ko').map(locale =>
    [locale, { name: 'Sample ' + locale, roadAddress: 'Sample road' }]))
  const details = [[126.98, 37.57], [129.0756, 35.1796], [null, null], [125, 37]].map(([longitude, latitude], i) =>
    ({ id: 900001 + i, name: '예시 시설', longitude, latitude, translations }))
  t.mock.method(globalThis, 'fetch', async url => {
    const locale = new URL(url).searchParams.get('locale')
    return Response.json(details.map(({ translations, ...entry }) => ({
      ...entry, name: Object.entries(translations).find(([k]) => k.toLowerCase() === locale)?.[1].name ?? entry.name,
    })))
  })
  for (const locale of SUPPORTED_LOCALES) {
    const file = locale === 'ko' ? '90.xml' : '90-' + locale.toLowerCase() + '.xml'
    const response = await shard(new Request('https://example.test/'), { params: Promise.resolve({ file }) })
    assert.equal(response.status, 200)
    const urls = [...(await response.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => decodeURI(match[1]))
    const expected = details.map(detail => 'https://geupddong.com' + facilitySeoSignals(detail, locale, true).canonical)
    assert.match(expected[0], /-11110\/toilet\//)
    assert.match(expected[1], /-26\d{3}\/toilet\//)
    assert.doesNotMatch(expected[2] + expected[3], /\/regions\//)
    assert.deepEqual(urls, expected, locale)
  }
})
