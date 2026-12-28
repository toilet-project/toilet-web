import { useMessages } from '../i18n/context'
import type { MobileAccountView, MobileTab } from './MobileNavigation'
import styles from './MobileAccountLoading.module.css'

// This fallback is in the initial map bundle. Keep account data, lists and growth code lazy.
export function MobileAccountFallback({ tab, accountView = 'home', onRetry }: {
  tab: Exclude<MobileTab, 'map'>; accountView?: MobileAccountView; onRetry?: () => void
}) {
  const t = useMessages()
  if (onRetry) return <section className="mobile-page lazy-panel-state">
    <p role="alert">{t('error.load')}</p><p>{t('error.retryHint')}</p>
    <button type="button" onClick={onRetry}>{t('error.retry')}</button>
  </section>
  return <section className="mobile-page" aria-label={t(tab === 'account' ? 'nav.account' : 'nav.notifications')}>
    {tab === 'account' && accountView === 'home' ? <MobileProfileLoading /> : <>
      <span role="status" className="sr-only">{t('common.loading')}</span>
      <div className={styles.panel} aria-hidden="true"><span /><span /><span /><span /></div>
    </>}
  </section>
}

export function MobileGrowthLoading() {
  const t = useMessages()
  return <>
    <span role="status" className="sr-only">{t('common.loading')}</span>
    <div className={`mobile-growth-body ${styles.growth}`} aria-hidden="true">
      <div className="mobile-growth-current"><span /><span /></div>
      <div className="mobile-growth-next"><span /><span /></div>
      <div className="mobile-growth-track" />
    </div>
  </>
}

export function MobileProfileLoading() {
  return <>
    <div className="mobile-page-heading" aria-hidden="true"><span className={styles.title} /></div>
    <div className="mobile-profile-card" aria-hidden="true">
      <div className="mobile-avatar" /><div className={styles.name}><span /><span /><span /></div>
    </div>
    <div className="mobile-growth-summary">
      <MobileGrowthLoading />
      <div className="mobile-growth-links" aria-hidden="true"><span className={styles.links} /></div>
    </div>
    <div className="mobile-account-links" aria-hidden="true">
      {Array.from({ length: 5 }, (_, index) => <div className={styles.row} key={index}><span /><span /></div>)}
    </div>
  </>
}
