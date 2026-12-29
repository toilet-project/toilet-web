import { useMessages } from '../i18n/context'
import styles from './HistoryLoading.module.css'

type HistoryVariant = 'likes' | 'notifications' | 'reports' | 'reviews'

export function HistoryCountLoading({ compact = false }: { compact?: boolean }) {
  return <span className={compact ? styles.badge : styles.count} aria-hidden="true" />
}

export function HistoryLoading({ variant, more = false }: { variant: HistoryVariant; more?: boolean }) {
  const t = useMessages()
  return <div role="status" className={styles[variant]}>
    <span className="sr-only">{t('common.loading')}</span>
    {Array.from({ length: more ? 1 : 4 }, (_, index) =>
      <div key={index} className={styles.row} aria-hidden="true">
        {variant === 'notifications' && <span className={styles.icon} />}
        <div className={styles.copy}>
          <span className={styles.title} />
          <span className={styles.detail} />
          {(variant === 'reviews' || variant === 'notifications') && <span className={styles.meta} />}
        </div>
        {variant !== 'notifications' && <span className={styles.action} />}
      </div>)}
  </div>
}
