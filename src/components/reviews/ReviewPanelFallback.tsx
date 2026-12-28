import { useMessages } from '../../i18n/context'
import { AccountHistoryLoading } from '../AccountSkeleton'

export function ReviewPanelFallback({ onRetry }: { onRetry?: () => void }) {
  const t = useMessages()
  if (!onRetry) return <AccountHistoryLoading variant="reviews" />
  return <p role="alert">{t('error.load')} <button type="button" onClick={onRetry}>{t('common.retry')}</button></p>
}
