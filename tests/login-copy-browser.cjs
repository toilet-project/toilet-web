// Signed-out fixture only: never perform OAuth, registration or a business write.
const assert = require('node:assert/strict')
const fs = require('node:fs'), path = require('node:path')
const { chromium } = require(process.env.PLAYWRIGHT_PACKAGE || 'playwright')
const origin = process.env.REVIEW_PREVIEW_ORIGIN || 'http://127.0.0.1:4187'
assert.ok(['http://127.0.0.1:4187', 'https://preview.geupddong.com'].includes(origin))
const output = process.env.REVIEW_SCREENSHOT_DIR || path.resolve('.tmp-login-copy-screenshots')
fs.mkdirSync(output, { recursive: true })
async function assertProviderOrder(surface) {
 const buttons = surface.locator('button.social-login')
 assert.deepEqual(await buttons.allTextContents(), ['Google로 계속하기', 'Kakao로 계속하기'])
 const google = await buttons.nth(0).boundingBox(), kakao = await buttons.nth(1).boundingBox()
 assert.ok(google && kakao && google.y + google.height <= kakao.y, 'Google must appear above Kakao')
}
async function assertMobileSearch(header) {
 assert.equal(await header.locator('.site-header-login:visible').count(), 0)
 const row = await header.locator('.site-topbar-inner, .topbar-inner').boundingBox()
 const input = await header.locator('.place-search-input').boundingBox()
 const flag = await header.locator('.language-selector-trigger').boundingBox()
 const end = flag ? flag.x - 10 : row.x + row.width
 assert.ok(Math.abs(input.x + input.width - end) <= 1, 'Search should occupy the entire space up to the language switch or right edge')
}
;(async () => {
 const browser = await chromium.launch({ channel: 'chrome', headless: true })
 try {
  for (const width of [320, 390, 1280]) {
   const context = await browser.newContext({ viewport: { width, height: 844 }, isMobile: width < 600, hasTouch: width < 600, serviceWorkers: 'block' })
   let writes = 0
   await context.route('**/*', route => {
    const req = route.request(), url = new URL(req.url())
    if (url.pathname === '/cdn-cgi/rum') return route.fulfill({ status: 204 })
    const headers = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true' }
    if (url.pathname === '/api/v1/analytics/events') return route.fulfill({ status: 204, headers })
    if (url.pathname === '/api/v1/auth/refresh') return route.fulfill({ status: 401, headers })
    if (url.pathname === '/api/v1/auth/me') return route.fulfill({ status: 401, headers })
    if (url.pathname === '/api/home-preview' || url.pathname === '/api/v1/growth/ranking')
      return route.fulfill({ headers, json: { items: [], me: null } })
    if (!['GET','HEAD','OPTIONS'].includes(req.method())) {
     writes++
     console.error('Unexpected write', req.method(), url.pathname)
     return route.abort()
    }
    if (url.pathname.includes('unread')) return route.fulfill({ json: { count: 0 } })
    if (url.pathname === '/api/v1/toilets') return route.fulfill({ json: { meta: { map_level: 4, display_type: 'MARKER', total_count: 0, result_count: 0 }, toilets: [], clusters: [] } })
    if (url.hostname === 'dapi.kakao.com') return route.abort()
    return route.continue()
   })
   await context.addInitScript(() => document.addEventListener('DOMContentLoaded', () => {
    const style = document.createElement('style'); style.textContent = 'nextjs-portal {display:none!important}'; document.head.append(style)
   }))
   const page = await context.newPage(), errors = []
   page.on('pageerror', error => errors.push(error.message))
   await page.goto(origin, { waitUntil: 'domcontentloaded' })
   const login = page.locator('button.site-header-login')
   await login.waitFor({ state: 'attached' })
   const rankCard = page.locator('#home-ranking')
   const guide = rankCard.getByRole('button', { name: '등급 안내' })
   const height = await rankCard.evaluate(el => el.offsetHeight)
   for (const key of ['Escape', 'close']) {
    await guide.click()
    const summary = page.getByRole('dialog', { name: '등급 안내', exact: true })
    await summary.waitFor()
    assert.equal(await summary.locator('li img').count(), 7)
    assert.equal(await summary.getByRole('link', { name: /상세 정보 보기/ }).getAttribute('href'), '/growth/ranks')
    if (key === 'Escape') await page.keyboard.press('Escape')
    else await summary.getByRole('button', { name: '닫기' }).click()
    await summary.waitFor({ state: 'detached' })
    assert.equal(await guide.evaluate(el => document.activeElement === el), true)
    assert.equal(await rankCard.evaluate(el => el.offsetHeight), height)
    assert.equal(page.url(), origin + '/')
   }
   if (width < 600) {
    await assertMobileSearch(page.locator('.site-topbar'))
    await page.locator('.site-mobile-nav a[href="/map?tab=account"]').click()
    const landing = page.locator('.mobile-login-landing')
    await landing.waitFor()
    await assertProviderOrder(landing)
   } else {
    await login.click()
    const homeLogin = page.locator('dialog.login-page[open]')
    await homeLogin.waitFor()
    await assertProviderOrder(homeLogin)
    const header = await page.locator('.site-topbar').boundingBox()
    const body = await homeLogin.boundingBox()
    const card = await homeLogin.locator('.login-modal').boundingBox()
    assert.ok(header && body && card && Math.abs(header.y + header.height - body.y) <= 1)
    assert.ok(Math.abs(card.x + card.width / 2 - width / 2) < 2)
    assert.ok(Math.abs(card.y + card.height / 2 - (body.y + body.height / 2)) < 2)
    assert.equal(await homeLogin.evaluate(el => getComputedStyle(el).backgroundColor), 'rgb(255, 255, 255)')
    assert.equal(await page.locator('.site-mobile-nav').isVisible(), false)
    await page.keyboard.press('Escape')
    await homeLogin.waitFor({ state: 'detached' })
    assert.equal(await login.evaluate(el => document.activeElement === el), true)
    assert.equal(page.url(), origin + '/')
   }
   assert.equal(writes, 0)
   assert.deepEqual(errors, [])
   if (process.argv.includes('--home-only')) {
    console.log(`PASS home login ${width}`)
    await context.close()
    continue
   }
   await page.goto(origin + '/map#review-test=36.3663520,127.3149258', { waitUntil: 'networkidle' })
   if (width < 600) await assertMobileSearch(page.locator('.topbar'))
   await page.locator('.place-card .review-entry').click()
   const dialog = page.getByRole('dialog', { name: '로그인 · 간편가입', exact: true })
   await dialog.waitFor()
   await assertProviderOrder(dialog)
   assert.equal(await dialog.locator('#login-modal-description').innerText(), '리뷰는 로그인 후 이용할 수 있어요.')
   assert.equal(await dialog.getByRole('button', { name: 'Google로 계속하기' }).isEnabled(), true)
   assert.equal(await dialog.getByRole('button', { name: 'Kakao로 계속하기' }).isEnabled(), true)
   assert.match(await dialog.locator('.login-policy-note').innerText(), /첫 가입 시 만 14세 이상 확인·필수 약관 동의/)
   assert.equal(await dialog.locator('.login-policy-links a').count(), 2)
   assert.equal(await dialog.evaluate(el => el.scrollWidth > el.clientWidth), false)
   await page.screenshot({ path: path.join(output, `review-login-${width}.png`) })
   await dialog.getByRole('button', { name: '로그인 창 닫기' }).click()
   if (width < 600) {
    for (const tab of ['알림', '내 페이지']) {
     await page.getByRole('navigation', { name: '하단 내비게이션' }).getByRole('button', { name: tab, exact: true }).click()
     await page.locator('.mobile-login-landing').getByRole('heading', { name: '로그인 · 간편가입', exact: true }).waitFor()
     await assertProviderOrder(page.locator('.mobile-login-landing'))
     assert.equal(await page.locator('.mobile-login-landing > p').first().innerText(), '구글·카카오로 간편하게 로그인하세요.')
     assert.equal(await page.getByRole('dialog').count(), 0)
     assert.equal(await page.locator('.mobile-login-landing').evaluate(el => el.scrollWidth > el.clientWidth), false)
     if (tab === '알림') await page.screenshot({ path: path.join(output, `notification-login-${width}.png`) })
    }
   } else {
    await page.getByRole('button', { name: '로그인 / 회원가입', exact: true }).click()
    assert.equal(await dialog.locator('#login-modal-description').innerText(), '구글·카카오로 간편하게 로그인하세요.')
    await assertProviderOrder(dialog)
   }
   assert.equal(writes, 0); assert.deepEqual(errors, [])
   console.log(`PASS login copy ${width}: short descriptions, shared title, Google above Kakao on all entry surfaces, policy links preserved; no business writes`)
   await context.close()
  }
 } finally { await browser.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
