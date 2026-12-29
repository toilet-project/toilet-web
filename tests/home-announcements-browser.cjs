// Run against the local web server. API responses and clipboard events are synthetic.
const assert = require('node:assert/strict')
const { chromium } = require(process.env.PLAYWRIGHT_PACKAGE || 'playwright')
const origin = process.env.REVIEW_PREVIEW_ORIGIN || 'http://127.0.0.1:4195'
assert.match(origin, /^http:\/\/(127\.0\.0\.1|localhost):\d+$/)

const post = { id: 1, title: '[업데이트]26.12.29 신규 기능 추가 및 새로운 홈 화면 안내', publishedAt: '2026-12-29T00:00:00+09:00', viewCount: 3 }
const content = '가까운 화장실을 찾아보세요.\n\n'.repeat(40) + '![홈 화면](/notices/home-20261228/nearest.png)'
const headers = {
  'access-control-allow-origin': origin, 'access-control-allow-credentials': 'true',
  'access-control-allow-methods': 'GET, POST, OPTIONS', 'access-control-allow-headers': 'content-type'
}

async function mock(route) {
  const request = route.request()
  const url = new URL(request.url())
  const send = json => route.fulfill({ json, headers })
  if (request.method() !== 'GET') return route.fulfill({ status: 204, headers })
  if (url.pathname.endsWith('/api/v1/announcements')) return send([post])
  if (url.pathname.endsWith('/api/v1/announcements/search')) {
    return send({ items: [post], page: 0, size: 8, totalElements: 1, totalPages: 1 })
  }
  if (url.pathname.endsWith('/api/v1/announcements/1')) return send({ ...post, content })
  if (url.origin !== origin || url.pathname.includes('/api/')) return route.fulfill({ status: 404, headers })
  return route.continue()
}

// Check React's portal event propagation without reading or writing the OS clipboard.
async function checkEvents(target, protectedText = true) {
  const allowed = await target.evaluate(el => ['copy', 'cut', 'dragstart'].map(type =>
    el.dispatchEvent(new Event(type, { bubbles: true, cancelable: true }))))
  assert.deepEqual(allowed, Array(3).fill(!protectedText), target.toString())
}

async function checkSelection(page, target) {
  await target.scrollIntoViewIfNeeded()
  const { x, y, width, height } = await target.boundingBox()
  await page.mouse.move(x + 2, y + height / 2)
  await page.mouse.down()
  await page.mouse.move(x + width - 2, y + height / 2, { steps: 8 })
  await page.mouse.up()
  assert.equal(await page.evaluate(() => getSelection().toString()), '', target.toString())
  await checkEvents(target)
}

async function verify(browser, mobile) {
  const context = await browser.newContext({
    viewport: { width: mobile ? 320 : 1440, height: 844 }, locale: 'ko-KR',
    isMobile: mobile, hasTouch: mobile, serviceWorkers: 'block', reducedMotion: 'reduce'
  })
  await context.route('**/*', mock)
  await context.routeWebSocket('**/*', socket =>
    new URL(socket.url()).host === new URL(origin).host ? socket.connectToServer() : socket.close())
  const page = await context.newPage()
  page.setDefaultTimeout(8000)
  await page.goto(origin, { waitUntil: 'domcontentloaded', timeout: 30000 })
  const card = page.locator('#home-announcements')
  await checkEvents(card.getByText(post.title))
  await checkSelection(page, card.locator('h2'))
  await card.locator('header button').click()

  const dialog = page.locator('dialog[open][aria-labelledby="announcement-title"]')
  if (!mobile) {
    const toggle = dialog.locator('header button[aria-controls]')
    assert.equal((await toggle.innerText()).trim(), '')
    assert.equal(await toggle.getAttribute('aria-label'), '목록 숨기기')
    const openColor = await toggle.evaluate(el => getComputedStyle(el).backgroundColor)
    await toggle.click()
    assert.equal(await toggle.getAttribute('aria-label'), '목록 열기')
    assert.notEqual(await toggle.evaluate(el => getComputedStyle(el).backgroundColor), openColor)
    await toggle.click()
  }
  const search = dialog.getByRole('searchbox')
  await search.fill('화장실')
  assert.notEqual(await search.evaluate(el => getComputedStyle(el).userSelect), 'none')
  await search.selectText()
  assert.equal(await search.evaluate(el => el.value.slice(el.selectionStart, el.selectionEnd)), '화장실')
  await checkEvents(search, false)
  await search.fill('')
  const row = dialog.locator('ol').getByText(post.title)
  await checkEvents(row)
  await row.click()

  const article = dialog.locator('article')
  const sticky = dialog.locator('header span[aria-hidden="true"]').filter({ hasText: post.title })
  await checkSelection(page, article.locator('p').first())
  const image = article.locator('img')
  assert.equal(await image.evaluate(el => el.draggable), false)
  assert.equal(await image.evaluate(el => el.dispatchEvent(new MouseEvent('contextmenu', {
    bubbles: true, cancelable: true
  }))), false)
  await checkEvents(image)
  assert.equal(await sticky.isVisible(), false)
  const readerWidth = await article.evaluate(el => el.clientWidth)
  await article.evaluate(el => el.scrollTop = el.scrollHeight)
  await sticky.waitFor({ state: 'visible' })
  assert.equal(await sticky.textContent(), post.title)
  assert.equal(await article.evaluate(el => el.clientWidth), readerWidth)
  assert.ok(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth))
  assert.ok(await dialog.locator('header > button:last-child').evaluate(el =>
    el.getBoundingClientRect().right <= el.closest('dialog').getBoundingClientRect().right))
  await article.evaluate(el => el.scrollTop = 0)
  await sticky.waitFor({ state: 'hidden' })
  await context.close()
  console.log('Announcement protections and scroll title passed', mobile ? 'mobile' : 'desktop')
}

;(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    await verify(browser, false)
    await verify(browser, true)
  } finally { await browser.close() }
})().catch(error => { console.error(error); process.exitCode = 1 })
