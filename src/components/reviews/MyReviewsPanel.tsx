import { useLocale, useMessages } from '../../i18n/context'
import { reviewErrorMessage } from '../../i18n/reviewErrors'
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { historyDateLabel, historyRange, selectHistory, type HistoryRange } from '../../lib/history'
import { MY_REVIEW_PAGE_SIZE, ReviewApiError } from '../../lib/reviewApi'
import { canManageReview, reviewAverageLabel, waitLabel, type Review } from '../../lib/review'
import { HistoryFilters, HistoryHeading } from '../HistoryControls'
import { AccountPagination } from '../AccountPagination'
import { HistoryCountLoading, HistoryLoading } from '../HistoryLoading'
import { historyScroller } from '../../lib/useHistoryWindow'
import { ReviewIcon } from './ReviewIcon'

export function MyReviewsPanel<T extends Review>({ reviews, loading, error, message, focusedReviewId, onRetry, onBack, onBackToList, onEdit, onDetach, remote }: {
  reviews: T[]; loading: boolean; error: string; message: string; onRetry: () => void; onBack?: () => void;
  onEdit: (review: T) => void; onDetach: (review: T) => void | Promise<void>;
  focusedReviewId?: string;
  onBackToList?: () => void;
  remote?: { range: HistoryRange; onRangeChange: (value: HistoryRange) => void; page: number; pageFailed: boolean; hasNext: boolean; onPage: (page: number) => void };
}) {
  const locale = useLocale(), t = useMessages()
  const [localRange, setRange] = useState(() => historyRange('all'))
  const range = remote?.range ?? localRange
  const [removingBusy, setRemovingBusy] = useState(false), [removalError, setRemovalError] = useState('')
  const removalLock = useRef(false)
  const [expanded, setExpanded] = useState<string | null>(focusedReviewId ?? null), [removing, setRemoving] = useState<string | null>(null)
  const matching = useMemo(() => selectHistory(reviews.filter(item => !item.authorRemoved), range), [reviews, range])
  const [localPage, setLocalPage] = useState(() => Math.floor(Math.max(0, matching.findIndex(item => item.id === focusedReviewId)) / MY_REVIEW_PAGE_SIZE))
  const totalPages = Math.max(1, Math.ceil(matching.length / MY_REVIEW_PAGE_SIZE))
  const page = remote?.page ?? Math.min(localPage, totalPages - 1)
  const hasNext = remote?.hasNext ?? page + 1 < totalPages
  const visible = remote ? matching : matching.slice(page * MY_REVIEW_PAGE_SIZE, (page + 1) * MY_REVIEW_PAGE_SIZE)
  const waitingForReviews = loading && (!remote || !matching.length)
  const panel = useRef<HTMLElement>(null)
  const previousPage = useRef(page)
  useLayoutEffect(() => {
    const changed = previousPage.current !== page
    previousPage.current = page
    if (!changed && !error) return
    const scroll = panel.current && historyScroller(panel.current)
    if (scroll) scroll.scrollTop = 0
    panel.current?.querySelector<HTMLElement>('.history-heading h1')?.focus({ preventScroll: true })
  }, [page, error])
  const clearDetail = () => { setExpanded(null); setRemoving(null); setRemovalError('') }
  function changePage(next: number) {
    if (removalLock.current || loading) return
    clearDetail()
    if (remote) remote.onPage(next)
    else setLocalPage(next)
  }
  function changeRange(value: HistoryRange) {
    if (removalLock.current) return
    clearDetail()
    if (remote) remote.onRangeChange(value)
    else { setRange(value); setLocalPage(0) }
  }
  const detach = async (item: T) => {
    if (removalLock.current || !canManageReview(item)) return
    removalLock.current = true; setRemovingBusy(true); setRemovalError('')
    try { await onDetach(item); setExpanded(null); setRemoving(null) }
    catch (error) { setRemovalError(error instanceof ReviewApiError ? reviewErrorMessage(error, locale) : t('review.detachFailed')) }
    finally { removalLock.current = false; setRemovingBusy(false) }
  }
  const focusedButton = useRef<HTMLButtonElement>(null)
  const focused = useRef(false)
  useEffect(() => {
    const button = focusedButton.current
    if (loading || error || !button || focused.current) return
    focused.current = true
    button.focus({ preventScroll: true })
    const scroller = historyScroller(button)
    if (scroller) {
      const card = button.getBoundingClientRect(), viewport = scroller.getBoundingClientRect()
      if (card.top < viewport.top || card.bottom > viewport.bottom) scroller.scrollTop += card.top - viewport.top - 12
    }
  }, [loading, error, focusedReviewId])
  return <section ref={panel} className="history-list history-reviews" aria-label={t('review.list')} aria-busy={loading}>
    <HistoryHeading title={t('nav.myReviews')} onClose={onBack} />
    <HistoryFilters embedded={Boolean(onBack)} value={range} count={matching.length} countLabel={waitingForReviews ? <HistoryCountLoading /> : remote ? t('history.loaded', { count: matching.length }) : undefined} onChange={changeRange} />
    {error && <div className="my-reports-retry"><p className="my-reports-retry-message" role="alert">{error}</p><button type="button" className="my-reports-retry-button" disabled={removingBusy} onClick={onRetry}>{t('common.retry')}</button></div>}
    {waitingForReviews ? <HistoryLoading variant="reviews" /> : (!error || remote?.pageFailed) && <>
      {message && <p className="rv-retention-note" role="status">{message}</p>}
      {!matching.length && <div className="history-empty"><strong>{t('review.empty')}</strong><p>{t('review.emptyHint')}</p></div>}
      {visible.map(item => <article className="history-card" key={item.id} inert={loading}>
        <button ref={item.id === focusedReviewId ? focusedButton : undefined} type="button" className="history-review-summary rv-my-item" aria-expanded={expanded === item.id} disabled={removingBusy} onClick={() => { setExpanded(expanded === item.id ? null : item.id); setRemoving(null); setRemovalError('') }}>
          <span className="rv-my-top"><strong>{item.toiletName}</strong><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg></span>
          <span className="rv-my-stars"><span title={t('review.average')}>★ {reviewAverageLabel(item)} / 5</span> <small>{t(item.paper ? 'review.paperShortYes' : 'review.paperShortNo')}</small></span>
          <span className="rv-my-comment">{item.comment || t('review.noCommentSummary')}</span>
          <span className="rv-my-meta"><time dateTime={item.createdAt}>{historyDateLabel(item.createdAt, locale)}</time><b>{t(canManageReview(item) ? 'review.editable' : 'review.expiredShort')}</b></span>
        </button>
        {expanded === item.id && <div className="history-review-detail">
          {removing === item.id ? <div className="history-remove-confirm"><strong>{t('review.detachTitle')}</strong><p><strong>{t('review.detachDetails')}</strong></p><p>{t('review.detachWarning')}</p>{removalError && <p role="alert">{removalError}</p>}<div className="history-review-actions"><button type="button" disabled={removingBusy} onClick={() => setRemoving(null)}>{t('common.cancel')}</button><button type="button" disabled={removingBusy || !canManageReview(item)} onClick={() => { void detach(item) }}>{t(removingBusy ? 'common.processing' : 'review.detachConfirm')}</button></div></div> : <>
            <div className="rv-full-review"><dl><div><dt>{t('review.satisfaction')}</dt><dd>★ {item.satisfaction} / 5</dd></div><div><dt>{t('review.cleanliness')}</dt><dd>★ {item.cleanliness} / 5</dd></div><div><dt>{t('review.paper')}</dt><dd>{t(item.paper ? 'review.paperYes' : 'review.paperNo')}</dd></div><div><dt>{t('review.wait')}</dt><dd>{waitLabel(item.waitMinutes, locale)}</dd></div></dl><p className="rv-full-comment">{item.comment || t('review.noComment')}</p><p className="rv-retention-note">{t('review.deadline', { date: historyDateLabel(new Date(Date.parse(item.createdAt) + 7 * 86400000).toISOString(), locale) })}</p></div>
            {canManageReview(item) ? <div className="history-review-actions"><button type="button" className="history-review-edit" onClick={() => onEdit(item)}>{t('common.edit')}</button><button type="button" className="history-review-remove" aria-label={t('review.detach')} title={t('review.detach')} onClick={() => setRemoving(item.id)}><ReviewIcon name="trash" size={18} /></button></div> : <p className="rv-deadline">{t('review.expired')}</p>}
          </>}
        </div>}
      </article>)}
      {onBackToList
        ? <button type="button" className="history-more" disabled={loading || removingBusy} onClick={onBackToList}>{t('review.backList')}</button>
        : <AccountPagination page={page} hasNext={hasNext} totalPages={remote ? undefined : totalPages}
          busy={loading || removingBusy} onPage={changePage} />}
    </>}
  </section>
}
