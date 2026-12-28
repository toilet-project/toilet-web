import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'
const read = path => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('compact account controls are scoped to account pages, not the shared inbox or map', async () => {
  const [mobile, desktop, layout, css] = await Promise.all([
    read('src/components/MobilePage.tsx'), read('src/components/AccountWorkspaceFrame.tsx'),
    read('src/app/applicationStyles.ts'), read('src/components/account-controls.css'),
  ])
  assert.ok(mobile.includes("tab === 'account' ? ' account-controls' : ''"))
  assert.ok(desktop.includes("view !== 'notifications' ? ' account-controls' : ''"))
  assert.ok(layout.indexOf("import '../components/account-controls.css'") > layout.indexOf("import '../components/history.css'"))
  assert.ok(!css.includes('!important'))
  assert.ok(!css.includes('.history-close')) // Preserve the established title/close alignment.
  assert.ok(!css.includes('.history-calendar-grid')) // Keep calendar-day and keyboard targets intact.
})

test('account selectors share keyboard and touch support without clipping the option list', async () => {
  const [css, select, history] = await Promise.all([read('src/components/account-controls.css'), read('src/components/AccountSelect.tsx'), read('src/components/history.css')])
  assert.match(css, /--account-control-height: 32px/)
  assert.match(css, /\.liked-sort-field button\[role=combobox\] \{ min-height: 44px;/)
  assert.match(css, /inset: -6px 0/)
  assert.match(css, /grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\) minmax\(64px, \.65fr\)/)
  for (const file of ['LikedToiletsPanel', 'growth/MobileAchievements', 'growth/GrowthGuide']) {
    assert.match(await read('src/components/' + file + '.tsx'), /<AccountSelect /)
  }
  assert.match(select, /role="combobox"/)
  assert.match(select, /role="listbox"/)
  assert.match(select, /aria-activedescendant/)
  assert.match(select, /aria-selected/)
  assert.doesNotMatch(history, /\.history-periods \.history-date-toggle\s*\{[^}]*margin-left: auto/)
  assert.ok(!css.includes('overflow: hidden'))
})

test('account loading keeps the workspace and reserves list rows with a screen reader status', async () => {
  const component = file => read('src/components/' + file + '.tsx')
  const [desktop, mobile, skeleton, rows, settings] = await Promise.all(
    ['AccountWorkspace', 'MobilePage', 'AccountSkeleton', 'HistoryLoading', 'AccountDialog'].map(component))
  assert.match(desktop, /profile === undefined\) return <AccountWorkspaceLoading view=\{view\}/)
  assert.match(mobile, /<MobileProfileLoading \/> : <AccountPanelLoading view=\{view\}/)
  for (const section of ['account-workspace-rail', 'account-workspace-content', 'account-home-card', 'achievement-cover', 'experience-history-tabs']) {
    assert.ok(skeleton.includes(section))
  }
  for (const file of ['LikedToiletsPanel', 'MyReportsPanel', 'NotificationPanel', 'reviews/MyReviewsPanel']) {
    assert.match(await component(file), /<HistoryLoading variant=/)
  }
  assert.match(rows, /className="sr-only"/)
  assert.match(rows, /aria-hidden="true"/)
  assert.match(settings, /className="sr-only">\{t\('account.agreementsLoading'\)\}/)
})

test('the three personal collections share pagination and put all first without changing the inbox default', async () => {
  for (const file of ['MyReportsPanel', 'reviews/MyReviewsPanel', 'growth/MobileAchievements']) {
    const source = await read('src/components/' + file + '.tsx')
    assert.match(source, /<AccountPagination\b/)
    assert.doesNotMatch(source, /<HistoryMore\b|className="achievement-more"/)
  }
  const controls = await read('src/components/HistoryControls.tsx')
  assert.match(controls, /recentFirst = false/)
  assert.match(controls, /\['all', '7', '30'\]/)
  assert.match(await read('src/components/NotificationPanel.tsx'), /<HistoryFilters recentFirst/)
})

test('the achievement promotion only opens the collection and the XP promotion keeps its guide', async () => {
  const banner = await read('src/components/HomePromotion.tsx')
  assert.match(banner, /accountHref\(key\)/)
  assert.match(banner, /key === 'experience' && <Link .*\/growth\/levels/)
  assert.doesNotMatch(banner, /#achievements/)
})
