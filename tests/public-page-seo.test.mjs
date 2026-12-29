import assert from 'node:assert/strict'
import test from 'node:test'
import { SUPPORTED_LOCALES } from '../src/i18n/locale.ts'
import { publicPagePaths, publicPageSignals, publicSitemapPaths } from '../src/i18n/publicPageSeo.ts'
import { growthMetadata } from '../src/i18n/growthPageSeo.ts'
import { localizedPublicPath } from '../src/i18n/routes.ts'
import { robotsPolicy } from '../src/lib/robotsPolicy.ts'

test('each public static address is canonical and all its language links return to it', () => {
  const paths = publicSitemapPaths(true, true)
  assert.equal(paths.length, 48)
  assert.equal(new Set(paths).size, 48)
  for (const route of publicPagePaths) {
    const languages = Object.fromEntries(SUPPORTED_LOCALES.map(locale => [locale, localizedPublicPath(route, locale)]))
    for (const locale of SUPPORTED_LOCALES) {
      const { alternates, robots } = publicPageSignals(route, locale, true, true)
      assert.deepEqual(robots, { index: true, follow: true })
      assert.equal(alternates.canonical, languages[locale])
      assert.deepEqual(alternates.languages, languages)
      assert.ok(paths.includes(alternates.canonical))
    }
  }
})

test('preview and disabled languages never advertise inactive pages', () => {
  assert.deepEqual(publicSitemapPaths(true, false), publicPagePaths)
  for (const foreignUi of [true, false]) {
    assert.deepEqual(publicSitemapPaths(false, foreignUi), ['/', '/policies/terms', '/policies/privacy', '/policies/location'])
    for (const path of publicPagePaths) {
      for (const locale of SUPPORTED_LOCALES) {
        const preview = publicPageSignals(path, locale, false, foreignUi)
        assert.deepEqual(preview.robots, { index: false, follow: false })
        assert.equal(preview.alternates.languages, undefined)
        const gated = publicPageSignals(path, locale, true, false)
        assert.deepEqual(gated.robots, { index: locale === 'ko', follow: locale === 'ko' })
        assert.equal(gated.alternates.languages, undefined)
      }
    }
  }
})

test('public guides describe each section separately without account-specific data', () => {
  for (const locale of SUPPORTED_LOCALES) {
    const ranks = growthMetadata('ranks', locale)
    const levels = growthMetadata('levels', locale)
    assert.notEqual(ranks.title.absolute, levels.title.absolute)
    assert.notEqual(ranks.description, levels.description)
    for (const metadata of [ranks, levels]) {
      assert.equal(metadata.openGraph.url, metadata.alternates.canonical)
      assert.equal(metadata.openGraph.description, metadata.description)
    }
  }
})

test('general search crawlers inherit the public web rule with no matching path exclusion', () => {
  const { rules } = robotsPolicy(true)
  const defaults = rules.find(rule => rule.userAgent === '*')
  assert.ok(defaults.allow.includes('/'))
  for (const name of ['Googlebot', 'Yeti', 'Bingbot', 'Daum', 'Applebot', 'DuckDuckBot', 'Baiduspider', 'YandexBot', 'OAI-SearchBot']) {
    assert.equal(rules.some(rule => [rule.userAgent].flat().some(token => token.toLowerCase() === name.toLowerCase())), false, name)
  }
  for (const path of publicSitemapPaths(true, true)) {
    assert.ok(!defaults.disallow.some(prefix => path.startsWith(prefix)), path)
    assert.doesNotMatch(path, /account|review-preview|verification|admin|login/)
  }
})
