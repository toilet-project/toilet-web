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
