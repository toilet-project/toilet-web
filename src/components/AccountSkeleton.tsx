'use client'

import type { ComponentProps } from 'react'
import type { AccountView } from './AccountWorkspace'
import { useMessages } from '../i18n/context'
import { HistoryLoading } from './HistoryLoading'
import styles from './AccountSkeleton.module.css'

export function AccountWorkspaceLoading({ view }: { view: AccountView }) {
  return <div className="account-workspace">
    <div className="account-workspace-rail" aria-hidden="true">
      <div className="account-workspace-profile"><span className="account-workspace-avatar" /><span className={styles.line} /></div>
      {Array.from({ length: 7 }, (_, i) => <div className={styles.menu} key={i}><span /><span /></div>)}
    </div>
    <div className="account-workspace-content">
      {view === 'home' ? <DesktopProfileLoading /> : <AccountPanelLoading view={view} desktop />}
    </div>
  </div>
}

export function AccountPanelLoading({ view, desktop = false }: { view: Exclude<AccountView, 'home'>; desktop?: boolean }) {
  if (view === 'achievements') return <div className={`achievement-page ${styles.achievements}${desktop ? ' is-desktop' : ''}`}>
    <div className="achievement-heading" aria-hidden="true"><span className={styles.title} /></div>
    <AchievementsLoading />
  </div>
  if (view === 'experience') return <div className={desktop ? 'experience-history experience-history--desktop' : 'experience-history'}>
    <div className="experience-history-heading" aria-hidden="true"><span className={styles.title} /></div>
    <div className="experience-history-tabs" aria-hidden="true"><span className={styles.tab} /></div>
    <ExperienceLoading />
  </div>
  if (view === 'settings') return <>
    <LoadingStatus />
    <div className={styles.heading} aria-hidden="true"><span className={styles.line} /></div>
    <div className={styles.settings} aria-hidden="true"><span /><span /><span /></div>
  </>
  return <AccountHistoryLoading variant={view} />
}

function DesktopProfileLoading() {
  return <>
    <div className="account-home-heading" aria-hidden="true"><span className={styles.title} /><span className={styles.intro} /></div>
    <div className="account-home-card">
      <div className="account-home-top" aria-hidden="true">
        <span className="account-home-avatar" />
        <div className="account-home-copy"><span className={styles.line} /><span className={styles.title} /><span className={styles.line} /></div>
        <span className={styles.edit} />
      </div>
      <DesktopGrowthLoading />
      <div className="account-home-guides has-history" aria-hidden="true"><span className={styles.guide} /><span className={styles.guide} /><span className={styles.guide} /></div>
    </div>
    <div className="account-home-message" aria-hidden="true"><span className={styles.intro} /></div>
    <CollectionLoading />
  </>
}

export function DesktopGrowthLoading() {
  return <>
    <LoadingStatus />
    <div className="account-home-growth" aria-hidden="true">
      <div>
        <div className="account-home-progress-heading"><span className={styles.line} /><span className={styles.amount} /></div>
        <div className="account-home-progress-track" />
        <div className="account-home-progress-caption"><span className={styles.line} /><span className={styles.line} /></div>
      </div>
      <div className="account-home-total"><span className={styles.line} /><span className={styles.amount} /></div>
    </div>
  </>
}

export function CollectionLoading() {
  return <div className="account-home-collection" aria-hidden="true">
    <div className="account-home-collection-heading"><span className={styles.title} /></div>
    <div className={styles.collection}><span /><span /><span /></div>
  </div>
}

export function AchievementsLoading() {
  return <>
    <LoadingStatus />
    <div aria-hidden="true">
      <div className="achievement-cover">
        <div className="achievement-cover-top"><span className={styles.title} /><span className={styles.medal} /></div>
        <div className="achievement-cover-stats"><span className={styles.stat} /><span className={styles.stat} /><span className={styles.stat} /></div>
      </div>
      <div className="achievement-tabs"><span className={styles.tab} /><span className={styles.tab} /></div>
      <div className={styles.filters}><span /><span /><span /></div>
      <div className="achievement-sticker-book"><div className="achievement-grid">
        {Array.from({ length: 10 }, (_, i) => <div className={styles.sticker} key={i}><span className={styles.medal} /><span className={styles.line} /></div>)}
      </div></div>
    </div>
  </>
}

export function AccountHistoryLoading({ variant }: Pick<ComponentProps<typeof HistoryLoading>, 'variant'>) {
  return <>
    <div aria-hidden="true" className={styles.history}>
      <div className={styles.heading}><span className={styles.line} /></div>
      <div className={styles.filters} data-view={variant}><span /><span /><span /></div>
    </div>
    <HistoryLoading variant={variant} />
  </>
}

function LoadingStatus() {
  const t = useMessages()
  return <span className="sr-only" role="status">{t('common.loading')}</span>
}

export function ExperienceLoading() {
  return <>
    <LoadingStatus />
    <div aria-hidden="true" className="experience-history-caption"><span className={styles.line} /><span className={styles.line} /></div>
    <div aria-hidden="true" className={styles.records}>
      {Array.from({ length: 6 }, (_, i) => <div key={i}><span /><span /><span /><span /></div>)}
    </div>
  </>
}
