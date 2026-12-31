// Run against a running web build. All member reads and writes stay inside this browser.
const assert = require('node:assert/strict')
const path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_MODULE_PATH || 'playwright')

const origin = process.env.RANKING_TEST_ORIGIN || 'https://preview.geupddong.com'
assert.ok(origin === 'https://preview.geupddong.com' ||
  (/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin) && new URL(origin).origin === origin),
'Only the preview site or a local 127.0.0.1 server is allowed')
const screenshots = process.env.RANKING_SCREENSHOT_DIR
const userId = '98765', originalName = '검증회원'
const required = [
  ['SERVICE_TERMS', '서비스 이용약관', '/policies/terms'],
  ['PRIVACY_COLLECTION', '개인정보 수집·이용', '/policies/privacy#collection'],
  ['AGE_14_PLUS', '만 14세 이상 확인', '/policies/terms#age'],
].map(([key, title, contentPath], i) => ({
  id: i + 1, key, title, contentPath, required: true, version: '1.0', effectiveAt: '2026-09-01',
}))
const ranking = {
  id: 4, key: 'RANKING_PUBLICATION', title: '경험치 랭킹 집계 및 닉네임 공개 동의',
  contentPath: '/policies/privacy#ranking', required: false, version: '1.0', effectiveAt: '2026-10-01',
}

async function mockAccount(context, signup, rejectNickname) {
  let consentRequired = signup, displayName = originalName, choice = null
  const pendingNickname = Promise.withResolvers()
  const writes = [], errors = []
  const consent = () => ({
    enabled: choice !== false, agreed: choice === true, version: ranking.version, contentPath: ranking.contentPath,
  })
  const headers = {
    'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, PUT, OPTIONS', 'Access-Control-Allow-Headers': 'content-type',
    'Cache-Control': 'no-store',
  }
  await context.route('**/*', route => {
    const request = route.request(), method = request.method()
    const url = new URL(request.url()), pathname = url.pathname
    const json = (value, status = 200) => route.fulfill({ json: value, status, headers })
    if (method === 'OPTIONS') return route.fulfill({ status: 204, headers })
    if (pathname.startsWith('/api/v1/')) {
      const endpoint = pathname.slice('/api/v1/'.length)
      if (endpoint === 'auth/me' && method === 'GET') {
        // Record a fresh active profile check between the mandatory and optional writes.
        if (writes.at(-1)?.type === 'required') writes.push({ type: 'active' })
        return json({ userId, displayName, roles: ['USER'], email: null, consentRequired,
          status: consentRequired ? 'PENDING_CONSENT' : 'ACTIVE', rankingConsentPending: !consentRequired && choice === null })
      }
      if (endpoint === 'policies' && method === 'GET') return json([...required, ranking])
      if (endpoint === 'auth/consents' && method === 'POST') {
        writes.push({ type: 'required', body: request.postDataJSON() })
        consentRequired = false
        return json({ consentRequired, missingPolicies: [], agreedPolicies: required })
      }
      if (endpoint === 'auth/me/profile' && method === 'PATCH') {
        const body = request.postDataJSON()
        writes.push({ type: 'nickname', body })
        if (rejectNickname) return pendingNickname.promise.then(() => json({}, 400))
        displayName = body.displayName
        return json({ displayName })
      }
      if (endpoint === 'auth/consents/ranking') {
        if (consentRequired) {
          errors.push('Attempted ranking consent before required consent')
          return json({}, 403)
        }
        if (method === 'GET') return json(consent())
        if (method === 'PUT') {
          const body = request.postDataJSON()
          writes.push({ type: 'ranking', body })
          choice = body.enabled
          return json(consent())
        }
      }
      if (endpoint.startsWith('auth/')) {
        errors.push(method + ' ' + endpoint)
        return json({}, 403)
      }
      if (endpoint === 'growth/ranking') return json({ items: choice ? [
        { rank: 1, level: 1, nickname: displayName, isMe: false },
      ] : [], me: null })
      if (endpoint === 'growth/award-notices') return json({ items: [] })
      if (endpoint === 'notifications/unread-count') return json({ count: 0 })
      if (endpoint === 'toilets/popular') return json({ views: [], reviews: [], likes: [] })
      return json([])
    }
    if (pathname === '/api/home-preview') return route.fulfill({
      headers: { ...headers, 'X-Home-Preview-TTL': '60000' }, json: { views: [], reviews: [], likes: [] },
    })
    if (!['GET', 'HEAD'].includes(method)) return route.fulfill({ status: 204, headers })
    // Only the web app and public map assets can bypass the fixtures.
    if (url.origin === origin && !pathname.startsWith('/api/')) return route.continue()
    if (!request.isNavigationRequest() && /\.(kakao\.com|daumcdn\.net|kakaocdn\.net)$/.test(url.hostname)
      && ['script', 'image', 'stylesheet', 'font'].includes(request.resourceType())) return route.continue()
    return route.abort('blockedbyclient')
  })
  return { writes, errors, releaseNickname: pendingNickname.resolve }
}

async function selectSignupTerms(form, choice, method) {
  const all = form.locator('.signup-actions > .signup-agree-all')
  const submit = form.locator('.signup-actions > .consent-submit')
  const items = form.locator('.consent-list input[type="checkbox"]')
  const optional = items.nth(required.length)
  await optional.waitFor()
  assert.equal(await items.count(), required.length + 1)
  assert.equal(await form.locator('.consent-all input').count(), 0)
  assert.equal(await optional.getAttribute('aria-label'), '[선택] 경험치 랭킹 공개')
  const note = form.locator('.signup-actions > small#signup-all-note')
  assert.equal((await all.innerText()).trim(), '전체 동의 후 가입')
  assert.equal(await all.getAttribute('aria-describedby'), 'signup-all-note')
  assert.doesNotMatch(await submit.getAttribute('aria-describedby') ?? '', /\bsignup-all-note\b/)
  assert.ok(await note.isVisible())
  assert.match(await note.innerText(), /선택 항목 포함/)
  assert.equal((await submit.innerText()).trim(), '가입하기')
  const [a, b, hint] = await Promise.all([all.boundingBox(), submit.boundingBox(), note.boundingBox()])
  assert.ok(Math.max(a.y, b.y) < Math.min(a.y + a.height, b.y + b.height), 'Signup buttons must share one row')
  assert.ok(a.x + a.width <= b.x && a.width / b.width >= 1.6 && a.width / b.width <= 2)
  assert.ok(hint.x >= a.x - 1 && hint.x + hint.width <= a.x + a.width + 1)
  const textLeft = await note.evaluate(element => {
    const range = document.createRange()
    range.selectNodeContents(element)
    return range.getBoundingClientRect().left
  })
  assert.ok(textLeft >= a.x && textLeft <= a.x + 8, 'Optional terms text must align with the left edge of the button')
  const gap = hint.y - (a.y + a.height)
  assert.ok(gap >= 0 && gap <= 6, 'Optional terms note must sit directly below the left button')

  async function verify(checked) {
    assert.deepEqual(await items.evaluateAll(nodes => nodes.map(node => node.checked)), checked)
    assert.equal(await submit.isEnabled(), checked.slice(0, required.length).every(Boolean))
  }
  await verify([false, false, false, false])
  assert.ok(await all.isEnabled())
  if (method === 'shortcut') return all

  for (let index = 0; index < required.length; index++) {
    await items.nth(index).check()
    await verify([...required.map((_, i) => i <= index), false])
  }
  if (method === 'required-only') return submit
  await optional.check()
  await verify([true, true, true, true])
  await items.first().uncheck()
  await verify([false, true, true, true])
  await items.first().check()
  await verify([true, true, true, true])
  if (!choice) {
    await optional.uncheck()
    await verify([true, true, true, false])
  }
  return submit
}

async function verifySignupDetails(page, form, nickname, writes) {
  const rows = form.locator('.consent-list .policy-disclosure')
  const checked = () => form.locator('input[type="checkbox"]').evaluateAll(inputs => inputs.map(input => input.checked))
  const before = await checked()
  assert.equal((await form.locator('#signup-nickname').boundingBox()).height, 56)
  for (const [index, policy] of [...required, ranking].entries()) {
    const row = rows.nth(index), toggle = row.locator('.policy-disclosure-toggle')
    const collapsed = async () => {
      assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
      assert.doesNotMatch(await row.innerText(), /v1\.0|\d{4}-\d{2}-\d{2}/)
      assert.equal((await toggle.boundingBox()).height, 36)
      assert.equal((await row.boundingBox()).height, 37)
    }
    await collapsed()
    await toggle.click()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
    assert.ok((await row.innerText()).includes('v1.0 · ' + policy.effectiveAt))
    assert.deepEqual(await checked(), before)
    await toggle.click()
    await collapsed()
    assert.deepEqual(await checked(), before)
  }

  const help = page.locator('dialog.signup-ranking-help')
  const link = 'a[href="/policies/privacy#ranking"]'
  const details = /닉네임·순위·레벨·등급/
  const closed = async () => {
    await help.waitFor({ state: 'hidden' })
    assert.doesNotMatch(await form.innerText(), details)
    assert.equal(await form.locator(link + ':visible').count(), 0)
    assert.equal(await form.locator('#signup-nickname').inputValue(), nickname)
    assert.deepEqual(await checked(), before)
    assert.deepEqual(writes, [])
  }
  await closed()
  for (const escape of [true, false]) {
    await form.locator('.signup-help-trigger').click()
    await help.locator(link).waitFor()
    assert.match(await help.innerText(), details)
    if (escape) {
      if (screenshots) await page.screenshot({ path: path.join(screenshots, 'signup-help.png'), animations: 'disabled' })
      await page.keyboard.press('Escape')
    } else await help.getByRole('button', { name: '확인', exact: true }).click()
    await closed()
  }
}

async function run(browser, { name, route, signup = false, choice, nickname = originalName, mobile = false,
  rejectNickname = false, method = 'manual' }) {
  const context = await browser.newContext({ serviceWorkers: 'block', locale: 'ko-KR',
    viewport: { width: mobile ? 390 : 1280, height: 844 }, isMobile: mobile, hasTouch: mobile })
  const { writes, errors, releaseNickname } = await mockAccount(context, signup, rejectNickname)
  const page = await context.newPage()
  page.on('pageerror', error => errors.push(error.message))
  const dialog = page.getByRole('dialog', { name: /랭킹/ }).and(page.locator('dialog:not(.signup-ranking-help)'))
  const form = page.locator('.consent-modal')
  const capture = async suffix => {
    if (screenshots) await page.screenshot({ path: path.join(screenshots, name + suffix + '.png'), animations: 'disabled' })
  }
  const expected = []
  try {
    const response = await page.goto(origin + route, { waitUntil: 'domcontentloaded' })
    assert.equal(response.status(), 200)
    if (signup) {
      const input = form.locator('input#signup-nickname')
      await input.waitFor()
      assert.equal(await input.inputValue(), originalName)
      const submit = await selectSignupTerms(form, choice, method)
      assert.match(await form.locator('#signup-name-note').innerText(), /랭킹 참여 시 비회원도 닉네임을 볼 수 있어요\./)
      if (nickname !== originalName) {
        await input.fill('가')
        assert.equal(await input.getAttribute('aria-invalid'), 'true')
        assert.equal(await form.locator('.signup-actions > button:disabled').count(), 2)
        await input.fill(nickname)
        assert.equal(await submit.isEnabled(), true)
      }
      if (name === 'signup-public') await verifySignupDetails(page, form, nickname, writes)
      if (method === 'shortcut') {
        assert.equal(await form.locator('.consent-list input:checked').count(), 0)
        assert.equal(await form.locator('.signup-actions > .consent-submit').isDisabled(), true)
      }
      assert.deepEqual(writes, [], 'Selecting terms and editing a name must not save any consent')
      await capture('')
      const request = rejectNickname && page.waitForRequest(r => r.method() === 'PATCH')
      await submit.click()
      expected.push({ type: 'required', body: { policyKeys: required.map(p => p.key) } }, { type: 'active' })
      if (nickname !== originalName) expected.push({ type: 'nickname', body: { displayName: nickname } })
      if (rejectNickname) {
        await request
        // A focus refresh can see the activated account while the edited name is still in flight.
        const refresh = page.waitForResponse(r => r.url().endsWith('/auth/me') && r.request().method() === 'GET')
        await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')))
        await (await refresh).finished()
        await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done()))))
        assert.ok(await input.isVisible())
        assert.equal(await dialog.count(), 0)
        releaseNickname()
        await page.getByRole('alertdialog').waitFor()
        assert.deepEqual(writes, expected, 'The original name must not be published when editing fails')
        assert.deepEqual(errors, [])
        console.log('PASS', name)
        return
      }
      await form.waitFor({ state: 'hidden' })
      if (route.includes('afterConsent=home')) await page.waitForURL(origin + '/')
    } else {
      await dialog.getByText(originalName, { exact: true }).waitFor()
      await capture('')
      assert.deepEqual(writes, [], 'Opening the disclosure must not change publication')
      const action = choice === null ? /닫기/ : choice ? /동의하고 공개|동의하고 참여/ : /공개하지 않기|참여하지 않기/
      await dialog.getByRole('button', { name: action }).click()
      await dialog.waitFor({ state: 'hidden' })
      if (choice === true) await page.locator('#home-ranking').getByText(originalName, { exact: true }).waitFor()
      if (choice === null) {
        await page.reload({ waitUntil: 'domcontentloaded' })
        const join = page.locator('#home-ranking').getByRole('button', { name: /랭킹 참여하기/ })
        await join.waitFor()
        assert.equal(await dialog.count(), 0)
        await join.click()
        await dialog.getByText(originalName, { exact: true }).waitFor()
        await page.keyboard.press('Escape')
        await dialog.waitFor({ state: 'hidden' })
      }
    }
    if (choice !== null) {
      expected.push({ type: 'ranking', body: { enabled: choice, version: ranking.version,
        expectedUserId: userId, expectedNickname: nickname } })
      assert.deepEqual(writes, expected)
      // Ignore the previous page's in-flight profile refresh after signup.
      await page.reload({ waitUntil: 'commit' })
      const read = await page.waitForRequest(r => new URL(r.url()).pathname === '/api/v1/auth/me' && r.method() === 'GET')
      const profile = await read.response()
      assert.ok(profile?.ok())
      assert.equal((await profile.json()).rankingConsentPending, false)
      const reopened = await dialog.or(form).first().waitFor({ state: 'visible', timeout: 1500 })
        .then(() => true, e => { if (e.name === 'TimeoutError') return false; throw e })
      assert.equal(reopened, false, 'A saved choice must not prompt again after reload')
    }
    assert.deepEqual(writes, expected)
    assert.deepEqual(errors, [])
    console.log('PASS', name)
  } catch (error) {
    await capture('-failure').catch(() => {})
    console.error(name, { writes, errors })
    throw error
  } finally { await context.close() }
}

;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const signup = { signup: true, route: '/map?login=success&consent=required' }
  try {
    await run(browser, { name: 'home-close', route: '/', choice: null, mobile: true })
    await run(browser, { name: 'home-agree', route: '/', choice: true })
    await run(browser, { name: 'map-decline', route: '/map?login=success', choice: false, mobile: true })
    await run(browser, { ...signup, name: 'signup-public', method: 'shortcut', choice: true, nickname: '초록두루마리', mobile: true })
    await run(browser, { ...signup, route: signup.route + '&afterConsent=home', name: 'signup-private', choice: false, mobile: true })
    await run(browser, { ...signup, name: 'signup-required-only', choice: false, method: 'required-only' })
    await run(browser, { ...signup, name: 'signup-manual-public', choice: true })
    await run(browser, { ...signup, name: 'nickname-failure', choice: true, nickname: '새닉네임', rejectNickname: true })
  } finally { await browser.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
