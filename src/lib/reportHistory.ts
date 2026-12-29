import type { ToiletReport, ToiletReportStatus } from '../api/reports.ts'
import { historyTimestamp, type HistoryRange } from './history.ts'

export type ReportFilter = 'ALL' | ToiletReportStatus
export type ReportCounts = Record<ReportFilter, number>
export type ReportHistoryPage = { items: ToiletReport[]; page: number; size: number; totalElements: number; hasNext: boolean; statusCounts: ReportCounts }
export const REPORT_PAGE_SIZE = 10
const statuses = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const
export const emptyReportCounts = (): ReportCounts => ({ ALL: 0, PENDING: 0, APPROVED: 0, REJECTED: 0, CANCELLED: 0 })
const integer = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0
const malformed = () => new Error('Invalid report history response')

export function reportHistoryPath(range: HistoryRange, filter: ReportFilter, page: number) {
  const query = new URLSearchParams({ page: String(page), size: String(REPORT_PAGE_SIZE) })
  if (range.period !== 'all') { query.set('from', range.from); query.set('to', range.to) }
  if (filter !== 'ALL') query.set('status', filter)
  return `/api/v1/reports/me/search?${query}`
}
export function decodeHistoryReport(value: unknown): ToiletReport {
  const r = value as ToiletReport | null
  if (!r || !integer(r.id) || r.id === 0 || (r.toiletId !== null && (!integer(r.toiletId) || r.toiletId === 0))
    || !statuses.includes(r.status) || !['COORDINATE_CORRECTION', 'OPEN_TIME_CORRECTION', 'FACILITY_MISSING', 'TEMPORARILY_CLOSED', 'NEW_FACILITY'].includes(r.reportType)
    || typeof r.createdAt !== 'string' || !Number.isFinite(historyTimestamp(r.createdAt))
    || (r.toiletName != null && typeof r.toiletName !== 'string') || (r.reason != null && typeof r.reason !== 'string')) throw malformed()
  return { ...r, toiletName: r.toiletName ?? '', reason: r.reason ?? '' }
}
export function decodeReportHistoryPage(value: unknown, page: number, filter: ReportFilter): ReportHistoryPage {
  const r = value as ReportHistoryPage | null
  if (!r || !Array.isArray(r.items) || r.page !== page || r.size !== REPORT_PAGE_SIZE || r.items.length > REPORT_PAGE_SIZE
    || !integer(r.totalElements) || typeof r.hasNext !== 'boolean' || !r.statusCounts
    || !['ALL', ...statuses].every(key => integer(r.statusCounts[key as ReportFilter]))
    || r.statusCounts.ALL !== statuses.reduce((sum, key) => sum + r.statusCounts[key], 0)
    || r.totalElements !== r.statusCounts[filter] || (r.hasNext && !r.items.length)) throw malformed()
  const items = r.items.map(decodeHistoryReport)
  if (new Set(items.map(item => item.id)).size !== items.length) throw malformed()
  return { ...r, items }
}
export type ReportHistorySnapshot = {
  items: ToiletReport[]; focused: ToiletReport | null; page: number; total: number; counts: ReportCounts; hasNext: boolean;
  loading: boolean; switching: boolean; loadingFocus: boolean; error: unknown; pageError: unknown; focusError: unknown
}
export const emptyReportHistory = (): ReportHistorySnapshot => ({ items: [], focused: null, page: 0, total: 0, counts: emptyReportCounts(), hasNext: false,
  loading: true, switching: false, loadingFocus: false, error: null, pageError: null, focusError: null })

// A notification may link to any page. Never insert an extra row into a full
// page or lose its tenth item. Closing the standalone detail restores the page.
export function reportSelection(items: ToiletReport[], focused: ToiletReport | null, expandedId: number | null) {
  if (focused && expandedId === focused.id && !items.some(item => item.id === focused.id))
    return { reports: [focused], standalone: true }
  return { reports: items, standalone: false }
}

/** One panel/owner only. A disposed or replaced query cannot publish private rows. */
export function createReportHistoryPager(readPage: (page: number) => Promise<ReportHistoryPage>, readFocus: (() => Promise<ToiletReport>) | null,
  publish: (value: ReportHistorySnapshot) => void, expired: (error: unknown) => boolean) {
  let state = emptyReportHistory(), generation = 0, disposed = false, requestedPage = 0
  const active = (token: number) => !disposed && token === generation
  const update = (patch: Partial<ReportHistorySnapshot>) => { state = { ...state, ...patch }; publish(state) }
  const fail = (error: unknown, key: 'error' | 'pageError' | 'focusError') => {
    if (expired(error)) { update({ ...emptyReportHistory(), loading: false }); disposed = true; return }
    update({ [key]: error })
  }
  async function load(token: number, index: number, initial: boolean) {
    requestedPage = index
    try {
      const page = await readPage(index)
      if (active(token)) update({ page: page.page, items: page.items, total: page.totalElements, counts: page.statusCounts, hasNext: page.hasNext })
    } catch (error) { if (active(token)) fail(error, initial ? 'error' : 'pageError') }
    finally { if (active(token)) update({ loading: false, switching: false }) }
  }
  function start() {
    if (disposed) return
    const token = ++generation
    update({ ...emptyReportHistory(), loadingFocus: Boolean(readFocus) })
    if (readFocus) void readFocus().then(focused => { if (active(token)) update({ focused }) })
      .catch(error => { if (active(token)) fail(error, 'focusError') })
      .finally(() => { if (active(token)) update({ loadingFocus: false }) })
    return load(token, 0, true)
  }
  const busy = () => disposed || state.loading || state.switching || state.loadingFocus
  function goTo(index: number) {
    if (busy() || state.error || !integer(index) || index === state.page || index * REPORT_PAGE_SIZE >= state.total) return
    update({ switching: true, pageError: null, focused: null, focusError: null })
    return load(generation, index, false)
  }
  return { start, goTo, retry: () => {
    if (busy()) return
    return state.pageError ? goTo(requestedPage) : start()
  }, dispose: () => { disposed = true; generation += 1 } }
}
