import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const source = file => readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8')

test('report and notification 401 share the profile expiration signal', () => {
  for (const file of ['api/reports.ts', 'api/notifications.ts']) assert.match(source(file), /response.status === 401\) throw new AuthExpiredError/)
  for (const file of ['lib/useReportHistory.ts', 'components/NotificationPanel.tsx']) {
    assert.match(source(file), /reason instanceof AuthExpiredError/)
    assert.match(source(file), /expireRef.current\(\)/)
  }
})
test('private panels remount per owner and late notification counters are guarded', () => {
  const app = source('App.tsx')
  assert.ok(app.includes('<MyReportsPanel key={`reports-${authProfile.userId}`}'))
  assert.ok(app.includes('owner={authProfile?.userId ?? null}'))
  const menu = source('components/NotificationMenu.tsx')
  assert.ok(menu.includes('<NotificationMenuFeed key={owner}'))
  assert.match(menu, /if \(!active.current\) return/)
  assert.match(menu, /reason instanceof AuthExpiredError/)
  assert.match(menu, /expire.current\(\)/)
  assert.match(app, /useHeaderNotifications\(authProfile\?\.userId, handleSessionExpired\)/)
  assert.match(source('components/MobilePage.tsx'), /<NotificationPanel key=\{profile.userId\}/)
  assert.ok(source('components/MobilePage.tsx').includes('account-reports-${profile.userId}'))
  assert.match(source('components/MobilePage.tsx'), /if \(!active.current\) return/)
})
test('expired session clears private details and retains only a navigation intent', () => {
  const app = source('App.tsx')
  assert.match(app, /clearSession\(\); setFocusedReportId\(null\)/)
  assert.match(source('api/auth.ts'), /function clearSession\(\) \{\s*browserSession.set\(null\)/)
  assert.match(app, /setReportTarget\(null\)/)
  assert.match(app, /setItem\(PENDING_INBOX_KEY, 'true'\)/)
  assert.match(app, /if \(openInbox\) \{ if \(isDesktop\) setIsNotificationsOpen\(true\); else setMobileTab\('notifications'\); return \}/)
})
test('notification writes guard unmount and never silently open detail on failure', () => {
  const panel=source('components/NotificationPanel.tsx')
  assert.match(panel, /if \(!mounted.current\) return/)
  assert.match(panel, /failure\(reason, t\('notification.readFailed'\)\)[^\n]*\n\s+return/)
  assert.match(panel, /disabled=\{writing \|\| isLoading\}/)
  assert.match(panel, /onClick=\{retry\}/)
})
