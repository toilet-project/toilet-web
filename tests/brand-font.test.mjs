import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { regionText } from '../src/components/regions/regionText.ts'
import { regionSeoCopy } from '../src/i18n/regionSeoCopy.ts'
import { provinceMapNames } from '../src/lib/regionAtlasLabels.ts'
import { provinces, districtsIn } from '../src/lib/regions.ts'

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8')
// Use the WOFF2 reader already bundled with Next's local font loader.
const fontFromBuffer = createRequire(import.meta.url)('next/dist/compiled/@next/font/dist/fontkit').default

function faces(name) {
  const css = read('src/fonts/' + name)
  return [...css.matchAll(/@font-face\s*\{([^}]+)\}/g)].map(([, rule]) => {
    assert.match(rule, /font-family: 'Jua';/)
    const [, url] = rule.match(/url\('([^']+)'\)/)
    const inline = url.startsWith('data:font/woff2;base64,')
    assert.match(rule, inline ? /font-display: block;/ : /font-display: optional;/)
    const data = inline ? Buffer.from(url.split(',')[1], 'base64')
      : readFileSync(new URL('../src/fonts/' + url, import.meta.url))
    const font = fontFromBuffer(data)
    assert.equal(font.familyName, 'Jua')
    const points = new Set()
    const [, ranges] = rule.match(/unicode-range: ([^;]+);/)
    for (const [, lower, upper = lower] of ranges.matchAll(/U\+([\dA-F]+)(?:-([\dA-F]+))?/g)) {
      for (let code = parseInt(lower, 16); code <= parseInt(upper, 16); code++) points.add(code)
    }
    assert.deepEqual(points, new Set(font.characterSet.filter(code => font.hasGlyphForCodePoint(code))))
    return { inline, points, bytes: data.length }
  })
}

test('all pages ship the small Jua wordmark with their first CSS, without a client font loader', () => {
  const root = read('src/app/layout.tsx')
  assert.match(root, /import '\.\.\/fonts\/wordmark\.css'/)
  assert.doesNotMatch(root + read('src/index.css'), /BrandFont|fonts\.(googleapis|gstatic)|fonts\/regions/)
  assert.doesNotMatch(read('src/app/applicationStyles.ts'), /fonts\/regions/)
  const [brand] = faces('wordmark.css')
  assert.ok(brand.inline && brand.bytes < 4_096)
  assert.deepEqual(brand.points, new Set([...'급똥GEUPDDONG'].map(char => char.codePointAt(0))))
  assert.match(read('public/fonts/Jua-OFL.txt'), /Copyright 2018 The Jua Project Authors/)
})

test('the profile dropdown has its typography before any growth page is visited', () => {
  const chrome = read('src/components/site-chrome.css')
  assert.match(read('src/components/HomePage.tsx'), /import '\.\/site-chrome\.css'/)
  assert.doesNotMatch(read('src/components/growth/growth.css'), /\.profile-menu/)
  assert.match(chrome, /\.profile-menu-panel a, \.profile-menu-panel button\s*\{[^}]*font: inherit;[^}]*font-weight:/)
  assert.match(chrome, /\.profile-menu-level\s*\{[^}]*font-weight:/)
  assert.match(chrome, /\.profile-menu-home strong\s*\{[^}]*text-overflow: ellipsis;/)
})

test('the atlas uses measured text and screen dimensions for its first interactive labels', () => {
  const canvas = read('src/components/regions/RegionAtlasCanvas.tsx')
  assert.match(canvas, /data-measured=\{Boolean\(screen && nameWidths\)\}/)
  assert.match(canvas, /document\.fonts\.load\(font, areas\.map\(area => area\.mapName\)/)
  assert.doesNotMatch(canvas, /document\.fonts\.(ready|addEventListener)/)
  assert.match(read('src/components/regions/regions.css'), /@media \(scripting: enabled\)\s*\{\s*\.region-atlas-labels\[data-measured="false"\] \{ visibility: hidden;/)
})

test('only fixed Korean labels use Jua so names like 통일전망타워(1층) stay in the body font', () => {
  const css = read('src/components/regions/regions.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const scopes = [...css.matchAll(/([^{}]+)\{[^{}]*font-family:[^;}]*Jua/g)]
  assert.equal(scopes.length, 1)
  const [, labels] = scopes[0][1].trim().match(/^\.region-main:lang\(ko\) :is\(([^)]+)\)$/)
  assert.match(labels, /\.region-atlas-wrap\b/)
  assert.match(labels, /\.region-hero\b/)
  assert.doesNotMatch(labels, /\.region-main\b|\.region-district-(?:layout|map-card)|\.district-map-(?:wrap|selection)|\.district-selection-|\.region-map-marker/)
  assert.doesNotMatch(labels, /\.region-facility-directory(?! > summary)/)
  assert.match(css, /\.region-map-marker\s*\{[^}]*font-family: var\(--font-body\)/)
})

test('both atlas layouts ship every Korean title, label and control in the first CSS', () => {
  for (const path of ['src/app/regions/layout.tsx', 'src/app/[language]/regions/layout.tsx']) {
    assert.match(read(path), /import '[./]+fonts\/regions\.css'/)
  }
  const [brand] = faces('wordmark.css')
  const [atlas, extra] = faces('regions.css')
  assert.ok(atlas.inline && atlas.bytes < 48 * 1024)
  assert.equal(extra.inline, false)
  const first = new Set([...brand.points, ...atlas.points])
  assert.equal(first.size, brand.points.size + atlas.points.size)
  assert.equal(new Set([...first, ...extra.points]).size, first.size + extra.points.size)
  const strings = [...Object.values(regionText('ko')), ...Object.values(provinceMapNames),
    regionSeoCopy('ko', {}).title, '0123456789,']
  for (const { name: province, code } of provinces) {
    strings.push(regionSeoCopy('ko', { province }).title)
    for (const { name: district } of districtsIn(code)) strings.push(regionSeoCopy('ko', { province, district }).title)
  }
  for (const char of new Set(strings.join('').match(/[가-힣A-Za-z0-9, ]/g))) {
    assert.ok(first.has(char.codePointAt(0)), 'Regenerate Jua subsets for ' + char)
  }
})
