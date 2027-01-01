import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
const parse = createRequire(import.meta.url)('next/dist/compiled/@next/font/dist/fontkit').default
const core = '/fonts/body/v2/core.woff2'

test('all routes preload only the body core from the same versioned path used by CSS', () => {
  const layout = read('src/app/layout.tsx')
  assert.match(layout, /import '\.\.\/fonts\/body\.css'/)
  const links = [...layout.matchAll(/<link [^>]*as="font"[^>]*>/g)]
  assert.equal(links.length, 1)
  assert.ok(links[0][0].includes('href="' + core + '"'))
  assert.match(links[0][0], /crossOrigin="anonymous"/)
  assert.match(read('public/_headers'), /\/fonts\/body\/v1\/\*\s+Cache-Control: public,max-age=31536000,immutable/)
  assert.match(read('public/_headers'), /\/fonts\/body\/v2\/\*\s+Cache-Control: public,max-age=31536000,immutable/)
  assert.match(read('public/fonts/Pretendard-OFL.txt'), /SIL OPEN FONT LICENSE/)
  assert.match(read('src/index.css'), /--font-body: 'Geupddong Sans',/)
  assert.match(read('src/index.css'), /input, textarea, select, option \{ font-family: inherit; \}/)
})

test('the variable core covers every current Korean facility name and full Hangul coverage stays disjoint', () => {
  const css = read('src/fonts/body.css')
  assert.equal(css.split("url('" + core + "')").length, 2, 'CSS must use the preloaded core exactly once')
  const seen = new Set()
  for (const [, rule] of css.matchAll(/@font-face\s*\{([^}]+)\}/g)) {
    assert.match(rule, /font-family: 'Geupddong Sans';/)
    assert.match(rule, /font-weight: 100 900;/)
    assert.match(rule, /font-display: block;/)
    const [, url] = rule.match(/url\('(\/fonts\/body\/v[12]\/[\w-]+\.woff2)'\)/)
    const file = readFileSync(new URL('../public' + url, import.meta.url))
    const font = parse(file)
    assert.equal(font.familyName, 'Geupddong Sans')
    const { min, max } = font.variationAxes.wght
    assert.ok(min <= 100 && max >= 900)
    for (const [, lower, upper = lower] of rule.matchAll(/U\+([\dA-F]+)(?:-([\dA-F]+))?/g)) {
      for (let i = parseInt(lower, 16); i <= parseInt(upper, 16); i++) {
        assert.ok(!seen.has(i) && font.hasGlyphForCodePoint(i), url + ' U+' + i.toString(16))
        seen.add(i)
      }
    }
    if (url === core) {
      assert.ok(file.length < 240 * 1024)
      const names = read('data/regions/toilet-district.json') + '통일전망타워(1층)'
      for (const c of new Set(names.match(/[가-힣A-Za-z0-9()]/g))) {
        assert.ok(font.hasGlyphForCodePoint(c.codePointAt(0)), 'Rebuild the body core for ' + c)
      }
    }
  }
  for (let i = 0xac00; i <= 0xd7a3; i++) assert.ok(seen.has(i))
})
