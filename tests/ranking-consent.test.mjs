import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { readFileSync } from 'node:fs'
import ts from 'typescript'
import { createElement as h } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { SUPPORTED_LOCALES } from '../src/i18n/locale.ts'
import { rankingConsentText } from '../src/i18n/rankingConsent.ts'
import { localizedPublicPath } from '../src/i18n/routes.ts'

const hooks = registerHooks({
  resolve(id, context, next) {
    try { return next(id, context) } catch (error) {
      if (error.code === 'ERR_MODULE_NOT_FOUND' && id.startsWith('.')) {
        for (const ext of ['.ts', '.tsx']) try { return next(id + ext, context) } catch {}
      }
      throw error
    }
  },
  load(url, context, next) {
    if (url.endsWith('.module.css')) return { format: 'module', shortCircuit: true, source: 'export default {}' }
    if (url.endsWith('.tsx')) return {
      format: 'module', shortCircuit: true,
      source: ts.transpileModule(readFileSync(new URL(url), 'utf8'), {
        compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      }).outputText,
    }
    return next(url, context)
  },
})
const { getRankingConsent, setRankingConsent, RANKING_CONSENT_CHANGED } = await import('../src/api/rankingConsent.ts')
const { RankingDisclosure } = await import('../src/components/RankingVisibility.tsx')
const { VisibilitySetting } = await import('../src/components/VisibilitySetting.tsx')
const { LocaleContext } = await import('../src/i18n/context.ts')
hooks.deregister()

const pending = { enabled: true, agreed: false, version: '1.0', contentPath: '/policies/privacy#ranking' }
const viewer = { userId: '1001', displayName: ' 토몽 ', email: 'private@example.net' }
const expected = { expectedUserId: '1001', expectedNickname: '토몽' }

test('a default-on preference is not consent, only versioned choices write and notify', async t => {
  const changes = []
  globalThis.window = new EventTarget()
  window.addEventListener(RANKING_CONSENT_CHANGED, event => changes.push(event.type))
  t.after(() => { delete globalThis.window })
  const writes = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.ok(url.endsWith('/api/v1/auth/consents/ranking'))
    assert.equal(init.cache, 'no-store')
    assert.equal(init.credentials, 'include')
    if (!init.method || init.method === 'GET') return Response.json({ ...pending, userId: 'hidden' })
    assert.equal(init.method, 'PUT')
    const body = JSON.parse(init.body)
    writes.push(body)
    return Response.json({ ...pending, enabled: body.enabled, agreed: body.enabled })
  })
  assert.deepEqual(await getRankingConsent(), pending)
  assert.deepEqual(writes, [])
  assert.deepEqual(changes, [])
  await assert.rejects(setRankingConsent(true, '2.0', viewer))
  await assert.rejects(setRankingConsent(true, pending.version, { ...viewer, userId: '' }))
  for (const enabled of [true, false]) {
    assert.deepEqual(await setRankingConsent(enabled, pending.version, viewer), { ...pending, enabled, agreed: enabled })
  }
  assert.deepEqual(writes, [{ enabled: true, version: '1.0', ...expected }, { enabled: false, version: '1.0', ...expected }])
  assert.equal(changes.length, 2)
})

test('invalid, unavailable or stale ranking responses never confirm publication or replay a write', async t => {
  const request = t.mock.method(globalThis, 'fetch')
  for (const change of [{ enabled: 1 }, { agreed: 'false' }, { enabled: false, agreed: true },
    { version: '2.0' }, { contentPath: 'https://other.invalid' }]) {
    request.mock.mockImplementation(async () => Response.json({ ...pending, ...change }))
    await assert.rejects(getRankingConsent(), /INVALID_RANKING_CONSENT/)
  }
  for (const status of [401, 404, 409, 503]) {
    request.mock.mockImplementation(async () => new Response(null, { status }))
    const count = request.mock.callCount()
    await assert.rejects(setRankingConsent(true, pending.version, viewer))
    assert.equal(request.mock.callCount(), count + 1)
  }
  request.mock.mockImplementation(async () => Response.json(pending))
  await assert.rejects(setRankingConsent(true, pending.version, viewer), /RANKING_CONSENT_NOT_SAVED/)
})

test('only consent reads refresh the session. Account conflicts never replay the choice', async t => {
  const methods = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    methods.push(init.method)
    if (methods.length === 1) return new Response(null, { status: 401 })
    if (url.endsWith('/auth/refresh')) return new Response(null, { status: 204 })
    if (init.method === 'GET') return Response.json(pending)
    assert.equal(JSON.parse(init.body).expectedNickname, '사용자')
    return new Response(null, { status: 409 })
  })
  assert.deepEqual(await getRankingConsent(), pending)
  await assert.rejects(setRankingConsent(true, pending.version, { ...viewer, displayName: 'private@example.net' }),
    error => error.constructor.name === 'RankingConsentChangedError')
  assert.deepEqual(methods, ['GET', 'POST', 'GET', 'PUT'])
})

test('localized consent displays the public nickname, terms version and a separate choice for refusal', () => {
  for (const locale of SUPPORTED_LOCALES) {
    const copy = rankingConsentText(locale)
    const render = displayName => renderToStaticMarkup(h(LocaleContext.Provider, { value: locale },
      h(RankingDisclosure, { displayName, version: '1.0', busy: false, onDecline() {} })))
    const html = render('토몽')
    for (const text of [copy.decline, copy.agree, copy.duration, copy.audience, copy.notice, 'v1.0',
      '<bdi>토몽</bdi>', localizedPublicPath(pending.contentPath, locale)]) assert.ok(html.includes(text))
    for (const name of [null, 'real@example.org', 'unsafe.com', '1234', '\n제어', '연락처01012345678']) {
      const safe = render(name)
      assert.ok(safe.includes('<bdi>' + copy.fallback + '</bdi>'))
      if (name) assert.ok(!safe.includes(name))
    }
  }
})

test('visibility switches are keyboard-operable form buttons and announce their state and help', () => {
  const unavailable = renderToStaticMarkup(h(VisibilitySetting, { title: '랭킹 집계 공개', help: '확인 중' }))
  assert.match(unavailable, /disabled=""/)
  assert.doesNotMatch(unavailable, /aria-checked|>ON<|>OFF</)
  for (const checked of [true, false]) {
    const html = renderToStaticMarkup(h(VisibilitySetting, { checked, title: '랭킹 집계 공개', help: '도움말', busy: true }))
    assert.match(html, /<button type="button"/)
    assert.match(html, /role="switch"/)
    assert.match(html, /aria-label="랭킹 집계 공개"/)
    assert.ok(html.includes('aria-checked="' + checked + '"'))
    assert.match(html, /aria-describedby=/)
    assert.match(html, /disabled=""/)
    assert.ok(html.includes(checked ? '>ON<' : '>OFF<'))
  }
})
