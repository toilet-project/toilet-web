// Check route-specific CSS ordering with an anonymous session. No API calls leave the browser.
const assert = require('node:assert/strict')
const { chromium } = require(process.env.PLAYWRIGHT_PACKAGE || 'playwright')
const origin = process.env.REVIEW_PREVIEW_ORIGIN || 'http://127.0.0.1:4195'
assert.ok(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin) || origin === 'https://preview.geupddong.com')

async function checkBar(nav, active) {
  await nav.locator(`:scope > :nth-child(${active + 1})[aria-current="page"]`).waitFor()
  const bar = await nav.evaluate(el => {
    const bounds = el.getBoundingClientRect()
    const targets = Array.from(el.children)
    return {
      active: targets.findIndex(t => t.getAttribute('aria-current') === 'page'),
      count: targets.length,
      bottom: Math.abs(bounds.bottom - innerHeight),
      reachable: targets.every(target => {
        const { x, y, width, height } = target.getBoundingClientRect()
        return target.contains(document.elementFromPoint(x + width / 2, y + height / 2))
      })
    }
  })
  assert.ok(bar.bottom <= 1 && bar.reachable, JSON.stringify(bar))
  assert.equal(bar.count, 5)
  assert.equal(bar.active, active)
}

async function run(browser, width, height, start) {
  const context = await browser.newContext({ viewport: { width, height }, isMobile: true, hasTouch: true,
    locale: 'ko-KR', serviceWorkers: 'block', reducedMotion: 'reduce' })
  try {
    await context.route('**/*', route => {
      const request = route.request(), url = new URL(request.url())
      if (url.origin === origin && request.method() === 'GET' && !url.pathname.startsWith('/api/') && !url.pathname.startsWith('/cdn-cgi/')) return route.continue()
      if (url.pathname === '/api/v1/announcements') return route.fulfill({ json: [] })
      return route.fulfill({ status: url.pathname.startsWith('/api/v1/auth/') ? 401 : 404, json: {} })
    })
    const page = await context.newPage()
    page.setDefaultTimeout(20000)
    if (origin.startsWith('http:')) await page.addInitScript(() => {
      document.addEventListener('DOMContentLoaded', () => {
        const style = document.createElement('style')
        style.textContent = 'nextjs-portal { pointer-events: none !important }'
        document.head.append(style)
      })
    })
    if (start === 'direct') {
      await page.goto(origin + '/map', { waitUntil: 'domcontentloaded' })
    } else {
      await page.goto(origin, { waitUntil: 'domcontentloaded' })
      const home = page.locator('.site-mobile-nav')
      await page.locator('#home-announcements[aria-busy="false"]').waitFor({ state: 'attached' })
      await checkBar(home, 0)
      await home.locator('a').nth(start).tap()
    }
    const map = page.locator('nav.mobile-navigation:has(> button:enabled)')
    await checkBar(map, start === 'direct' ? 1 : start)
    for (const index of [3, 4, 1]) {
      const tab = map.locator(':scope > *').nth(index)
      await tab.tap()
      await checkBar(map, index)
    }
    await map.locator('a').first().tap()
    await checkBar(page.locator('.site-mobile-nav'), 0)
    console.log('Bottom navigation passed', width, height, start)
  } finally { await context.close() }
}

;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    for (const start of [1, 3, 4, 'direct']) await run(browser, 390, 844, start)
    await run(browser, 844, 390, 1)
  } finally { await browser.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
