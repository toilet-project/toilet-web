'use client'

import { useLocale, useMessages } from '../../i18n/context'
import { reviewErrorMessage } from '../../i18n/reviewErrors'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { reviewApi } from '../../api/reviews'
import { publicReviewSummaries } from '../../api/publicReviewSummaries'
import { ReviewApiError, type StoredReview } from '../../lib/reviewApi'
import { firstReviewPage, readReviewPage } from '../../lib/myReviewPage'
import { historyRange } from '../../lib/history'
import { canManageReview, type ReviewInput } from '../../lib/review'
import { requireReviewFix, reviewLocationProblem, ReviewGateError } from '../../lib/reviewLocation'
import { isMobileReviewDevice } from '../../lib/reviewDevice'
import { invalidatePublicReviewPrefetch } from '../../lib/publicReviewPrefetch'
import { trackEvent } from '../../lib/analytics'
import { refreshGrowth } from '../../lib/memberGrowth'
import type { ReviewEligibility } from './ReviewDialog'
import { ReviewDialog, ReviewModal, MyReviewsPanel } from './ReviewLazyPanels'
import type { MineNavigation, PreviewReviewSummary, ReviewAccess, ReviewEntryState, ReviewTarget } from './useIntegratedReviewPreview'

type Entry = ReviewEntryState & { id: number }
type ExistingPrompt = { reviewId: string; toiletId: number; toiletName: string }
const sameInput = (toiletId: number, v: ReviewInput) => JSON.stringify([toiletId, v.satisfaction, v.cleanliness, v.paper, v.waitMinutes, v.comment])

/** Server-backed mode. No memory fallback after an API error, and no writes to fixture facilities. */
export function useReviewApi(owner: string | null, access: ReviewAccess, navigation?: MineNavigation) {
  const locale = useLocale(), t = useMessages()
  const apiMessage = (error: unknown) => reviewErrorMessage(error, locale)
  const [target, setTarget] = useState<ReviewTarget | null>(null), [editing, setEditing] = useState<StoredReview | null>(null)
  const [mine, setMine] = useState(false), [saved, setSaved] = useState(false)
  const [existingPrompt, setExistingPrompt] = useState<ExistingPrompt | null>(null)
  const [entry, setEntry] = useState<Entry | null>(null), entryRef = useRef<Entry | null>(null)
  const [eligibility, setEligibility] = useState<ReviewEligibility>({ status: 'ready', message: '' })
  const [items, setItems] = useState<StoredReview[]>([]), [range, setRange] = useState(() => historyRange('all'))
  const [listLoading, setListLoading] = useState(false), [listError, setListError] = useState('')
  const [position, setPosition] = useState(firstReviewPage)
  const [failedPage, setFailedPage] = useState<number | null>(null)
  const [message, setMessage] = useState(''), [focus, setFocus] = useState<(ExistingPrompt & { separate?: StoredReview }) | null>(null)
  const [summaries, setSummaries] = useState<Record<number, PreviewReviewSummary>>({})
  const epoch = useRef(0), ownerRef = useRef(owner), mounted = useRef(true), writing = useRef(false)
  const summaryEpoch = useRef(0)
  const attempt = useRef<{ fingerprint: string; key: string } | null>(null)
  const current = (token: number) => mounted.current && token === epoch.current && ownerRef.current === owner
  const updateEntry = (value: Entry | null) => { entryRef.current = value; setEntry(value) }
  useEffect(() => {
    const life = mounted, generation = epoch
    life.current = true
    return () => { life.current = false; generation.current++ }
  }, [])
  useLayoutEffect(() => {
    if (ownerRef.current === owner) return
    ownerRef.current = owner; epoch.current++; attempt.current = null
    updateEntry(null); setItems([]); setMine(false); setTarget(null); setEditing(null); setSaved(false); setExistingPrompt(null)
    setListLoading(false); setListError(''); setPosition(firstReviewPage); setFailedPage(null); setFocus(null); setMessage(''); setSummaries({})
  }, [owner])
  useLayoutEffect(() => {
    if (entryRef.current) { epoch.current++; updateEntry(null) }
  }, [navigation?.contextKey])
  // Summary is public but names/author state are not cached. Only the selected facility is loaded.
  useEffect(() => {
    const id = navigation?.toiletId
    if (!id || id <= 0) return
    let active = true
    const clear = () => setSummaries(values => { const next = { ...values }; delete next[id]; return next })
    const load = () => {
      const token = ++summaryEpoch.current
      void publicReviewSummaries.get(id).then(value => {
        if (active && token === summaryEpoch.current) setSummaries({ [id]: summaryValue(value) })
      }).catch(() => { if (active && token === summaryEpoch.current) clear() })
    }
    load(); window.addEventListener('focus', load)
    return () => { active = false; window.removeEventListener('focus', load) }
  }, [navigation?.toiletId, owner])

  async function session(token: number) {
    if (!owner || !current(token)) throw new ReviewGateError('로그인 후 리뷰를 이용해 주세요.', 'session')
    let active = true, timer: ReturnType<typeof setTimeout> | undefined
    try {
      const valid = await Promise.race([access.verifySession(() => active && current(token)), new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new ReviewGateError('로그인 확인이 지연되고 있어요. 다시 시도해 주세요.', 'session')), 12_000) })])
      if (!valid || !current(token)) throw new ReviewGateError('로그인을 다시 확인해 주세요.', 'session')
    } finally { active = false; clearTimeout(timer) }
  }
  function authFailure(error: unknown) {
    if (error instanceof ReviewApiError && error.code === 'AUTHENTICATION_REQUIRED') {
      setItems([]); setFocus(null); setPosition(firstReviewPage); setTarget(null); setEditing(null); attempt.current = null; access.requireLogin()
    }
  }
  function close() {
    epoch.current++; updateEntry(null); setTarget(null); setEditing(null); setSaved(false); setMine(false); setExistingPrompt(null)
    setItems([]); setListLoading(false); setPosition(firstReviewPage); setFailedPage(null); setFocus(null); setMessage(''); attempt.current = null
  }
  async function loadMine(nextRange: typeof range, {
    nextPosition = firstReviewPage, focused = null, notice = '', switching = false,
  }: { nextPosition?: typeof position; focused?: ExistingPrompt | null; notice?: string; switching?: boolean } = {}) {
    if (!owner) { access.requireLogin(); return }
    const token = ++epoch.current
    setRange(nextRange); setFocus(focused); setFailedPage(null)
    if (!switching) { setItems([]); setPosition(nextPosition) }
    setMessage(focused ? t('review.existingHint') : notice)
    setListLoading(true); setListError('')
    try {
      await session(token)
      if (!current(token)) return
      const result = await readReviewPage({ read: cursor => reviewApi.mine(nextRange, cursor), detail: reviewApi.detail }, nextPosition, focused)
      if (!current(token)) return
      if (focused && result.separate) setFocus({ ...focused, separate: result.separate })
      setItems(result.items); setPosition(result.position)
    } catch (error) {
      if (!current(token)) return
      authFailure(error)
      if (switching && error instanceof ReviewApiError && ['NETWORK', 'REQUEST_FAILED'].includes(error.code)) {
        setFailedPage(nextPosition.page)
      }
      setListError(apiMessage(error))
    }
    finally { if (current(token)) setListLoading(false) }
  }
  function showMine(focused: ExistingPrompt | null) {
    if (!owner) { access.requireLogin(); return }
    trackEvent('screen_view', { screen: 'my_reviews' })
    updateEntry(null); setMine(true); setTarget(null); setEditing(null); setSaved(false); setExistingPrompt(null)
    navigation?.onOpen()
    return loadMine(historyRange('all'), { focused })
  }
  const openMine = () => showMine(null)
  function changePage(next: number) {
    if (listLoading || writing.current || next === position.page || position.cursors[next] === undefined) return
    void loadMine(range, { nextPosition: { ...position, page: next }, switching: true })
  }
  function promptExisting(next: ReviewTarget, reviewId: string) {
    updateEntry(null); setMine(false); setTarget(null); setEditing(null); setSaved(false)
    setExistingPrompt({ reviewId, toiletId: next.id, toiletName: next.name })
  }
  function dismissExisting() { epoch.current++; setExistingPrompt(null) }
  function viewExisting() {
    const prompt = existingPrompt
    if (!prompt) return
    void showMine(prompt)
  }
  async function check(next: ReviewTarget, fresh = false, inEditor = false) {
    if (!owner) { access.requireLogin(); return }
    if (next.id <= 0) { updateEntry({ id: next.id, status: 'notice', message: t('review.testOnly') }); return }
    const token = ++epoch.current
    if (inEditor) setEligibility({ status: 'checking', message: t('review.checkingLocation') })
    else updateEntry({ id: next.id, status: 'checking', message: t('review.checkingAccess') })
    try {
      const [, status] = await Promise.all([session(token), reviewApi.status(next.id)])
      if (!current(token)) return
      if (!status.canCreate) {
        if (status.existingReviewId) { promptExisting(next, status.existingReviewId); return }
        throw new ReviewApiError('REVIEW_ALREADY_EXISTS', '작성 후 24시간이 지나야 다시 리뷰를 남길 수 있어요.')
      }
      if (!inEditor) updateEntry({ id: next.id, status: 'checking', message: t('review.checkingLocation') })
      await requireReviewFix(next, { fresh })
      if (!current(token)) return
      setEligibility({ status: 'ready', message: '' })
      if (!inEditor) { updateEntry(null); setTarget(next); setEditing(null); attempt.current = null; trackEvent('screen_view', { screen: 'review_write' }) }
    } catch (error) {
      if (!current(token)) return
      epoch.current++; authFailure(error)
      if (inEditor) setEligibility({ status: 'blocked', message: apiMessage(error) })
      else updateEntry({ id: next.id, status: error instanceof ReviewGateError && error.code === 'distance' || error instanceof ReviewApiError && error.code === 'REVIEW_ALREADY_EXISTS' ? 'notice' : 'retry', message: apiMessage(error) })
    }
  }
  function open(next: ReviewTarget) {
    if (entryRef.current?.status === 'checking') return
    if (!owner) { access.requireLogin(); return }
    if (!isMobileReviewDevice()) {
      updateEntry({ id: next.id, status: 'notice', message: t('review.mobileRequired') })
      return
    }
    const fresh = entryRef.current?.id === next.id && entryRef.current.status === 'retry'
    setMine(false); setSaved(false); setTarget(null); setEditing(null); setExistingPrompt(null)
    void check(next, fresh)
  }
  async function edit(item: StoredReview) {
    const token = ++epoch.current
    setListLoading(true); setListError(''); setFailedPage(null)
    try {
      await session(token); if (!current(token)) return
      const latest = await reviewApi.detail(item.id)
      if (!current(token)) return
      if (!canManageReview(latest)) throw new ReviewApiError('REVIEW_EDIT_EXPIRED', '작성 후 7일이 지나 수정할 수 없어요.')
      setEditing(latest); setTarget({ id: latest.toiletId, name: latest.toiletName, latitude: null, longitude: null })
    } catch (error) { if (current(token)) { authFailure(error); setListError(apiMessage(error)) } }
    finally { if (current(token)) setListLoading(false) }
  }
  async function refreshSummary(id: number) {
    if (navigation?.toiletId !== id) return
    const account = ownerRef.current
    const token = ++summaryEpoch.current
    try {
      const value = await publicReviewSummaries.get(id)
      if (mounted.current && token === summaryEpoch.current && account === ownerRef.current) setSummaries({ [id]: summaryValue(value) })
    } catch { if (mounted.current && token === summaryEpoch.current) setSummaries({}) }
  }
  async function save(value: ReviewInput) {
    if (!target || writing.current) throw new ReviewGateError('리뷰 저장 상태를 확인해 주세요.')
    const token = epoch.current, facility = target, previous = editing
    writing.current = true
    try {
      await session(token); if (!current(token)) return
      let stored: StoredReview
      if (previous) stored = await reviewApi.edit(previous, value)
      else {
        const status = await reviewApi.status(facility.id)
        if (!current(token)) return
        if (!status.canCreate) {
          if (status.existingReviewId) { promptExisting(facility, status.existingReviewId); return }
          throw new ReviewApiError('REVIEW_ALREADY_EXISTS', '작성 후 24시간이 지나야 다시 리뷰를 남길 수 있어요.')
        }
        const fix = await requireReviewFix(facility)
        if (!current(token)) return
        const problem = reviewLocationProblem(facility, fix)
        if (problem) throw new ReviewGateError(problem)
        const fingerprint = sameInput(facility.id, value)
        if (attempt.current?.fingerprint !== fingerprint) attempt.current = { fingerprint, key: crypto.randomUUID() }
        stored = await reviewApi.create(facility.id, value, { latitude: fix.coords.latitude, longitude: fix.coords.longitude, accuracyMeters: fix.coords.accuracy, measuredAt: new Date(fix.timestamp).toISOString() }, attempt.current.key)
      }
      publicReviewSummaries.invalidate(facility.id)
      invalidatePublicReviewPrefetch(facility.id)
      if (!current(token)) return
      attempt.current = null
      if (focus?.separate?.id === stored.id) setFocus({ ...focus, separate: stored })
      else setItems(values => values.map(item => item.id === stored.id ? stored : item))
      refreshGrowth(owner)
      setTarget(null); setEditing(null); setSaved(true); void refreshSummary(facility.id)
      trackEvent('review_submit', { success: true })
    } catch (error) {
      if (!current(token)) return
      trackEvent('review_submit', { success: false })
      if (error instanceof ReviewApiError && error.code === 'REVIEW_ALREADY_EXISTS' && error.existingReviewId) { promptExisting(facility, error.existingReviewId); return }
      authFailure(error); throw error
    } finally { writing.current = false }
  }
  async function detach(item: StoredReview) {
    if (writing.current) throw new ReviewApiError('BUSY', '처리 중이에요. 잠시 기다려 주세요.')
    const token = epoch.current
    writing.current = true
    try {
      await session(token); if (!current(token)) return
      await reviewApi.detach(item)
      publicReviewSummaries.invalidate(item.toiletId)
      invalidatePublicReviewPrefetch(item.toiletId)
      if (!current(token)) return
      refreshGrowth(owner)
      void refreshSummary(item.toiletId)
      const lastOnPage = items.length === 1 && position.page > 0
      if (focus?.separate) {
        setFocus(null); setMessage(t('review.detached'))
      } else if (position.cursors.length > position.page + 1 || lastOnPage) {
        void loadMine(range, { nextPosition: { ...position, page: lastOnPage ? position.page - 1 : position.page }, notice: t('review.detached') })
      } else {
        setFocus(null)
        setItems(values => values.filter(v => v.id !== item.id))
        setMessage(t('review.detached'))
      }
    } catch (error) { if (current(token)) { authFailure(error); throw error } }
    finally { writing.current = false }
  }
  const closeOverlay = () => { if (writing.current) return; if (!mine) close(); else { epoch.current++; setTarget(null); setEditing(null); setSaved(false) } }
  const content = <MyReviewsPanel key={`${owner}:${focus?.reviewId ?? ''}`} reviews={focus?.separate ? [focus.separate] : items}
    onBackToList={focus?.separate ? () => { setFocus(null); setMessage('') } : undefined}
    focusedReviewId={focus?.reviewId} loading={listLoading} error={listError} message={message}
    onRetry={() => { if (failedPage !== null) changePage(failedPage); else void loadMine(range, { nextPosition: position, focused: focus, notice: message }) }}
    onBack={navigation?.embedded ? () => { if (!writing.current) { close(); navigation.onClose() } } : undefined}
    onEdit={item => { void edit(item) }} onDetach={detach} remote={{ range, onRangeChange: value => { void loadMine(value) },
      page: position.page, pageFailed: failedPage !== null, hasNext: position.cursors.length > position.page + 1, onPage: changePage }} />
  const modal = target ? <ReviewDialog key={`${owner}:${editing?.id ?? target.id}`} toiletName={target.name} initial={editing ?? undefined} onClose={closeOverlay} onSave={save}
    eligibility={editing ? undefined : eligibility} onRetryEligibility={editing ? undefined : () => { void check(target, true, true) }} />
    : saved ? <ReviewModal title={t('review.saved')} onClose={closeOverlay} footer={<div className="rv-two-actions"><button className="rv-secondary" onClick={closeOverlay}>{t(mine ? 'review.backList' : 'detail.back')}</button><button className="rv-primary" onClick={() => { void openMine() }}>{t('review.viewMine')}</button></div>}><div className="rv-complete"><h1>{t('review.savedTitle')}</h1><p>{t('review.savedHint')}</p></div></ReviewModal>
    : existingPrompt ? <ReviewModal title={t('review.existingTitle')} onClose={dismissExisting} footer={<div className="rv-two-actions"><button className="rv-secondary" onClick={dismissExisting}>{t('common.back')}</button><button className="rv-primary" onClick={viewExisting}>{t('review.viewMine')}</button></div>}><div className="rv-complete"><h1>{existingPrompt.toiletName}</h1><p>{t('review.existingQuestion')}</p></div></ReviewModal>
    : mine && !navigation?.embedded ? <ReviewModal title={t('nav.myReviews')} onClose={() => { if (!writing.current) close() }}>{content}</ReviewModal> : null
  return { open, openMine, close, summary: (id: number) => summaries[id], entryState: (id: number) => entry?.id === id ? entry : undefined,
    modal, page: mine && navigation?.embedded ? content : null, active: Boolean(target || saved || existingPrompt || mine || listLoading || entry?.status === 'checking') }
}
function summaryValue(value: Awaited<ReturnType<typeof reviewApi.summary>>): PreviewReviewSummary {
  return { count: value.count, rating: value.rating === null ? '—' : String(value.rating), paper: value.paperPercent,
    congestion: value.latestWaitMinutes === null ? '정보 없음' : value.latestWaitMinutes === 0 ? '원활' : '대기', crowding: value.crowding, source: 'api' }
}
