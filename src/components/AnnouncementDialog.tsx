'use client'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { loadAnnouncement, searchAnnouncements } from '../api/announcements'
import { useLocale, useMessages } from '../i18n/context'
import { homeCards } from '../i18n/homeCards'
import { adjacentNotice, announcementDate, noticePageSize, type Announcement, type NoticeFilters } from '../lib/announcements'
import { useCard } from './useHomeCard'
import { useHomeDialog } from './useHomeDialog'
import styles from './AnnouncementDialog.module.css'

const blank: NoticeFilters = { q: '', from: '', to: '' }

function Posted({ at }: { at: string }) {
  return <time dateTime={at}>{announcementDate(at)}</time>
}

function LoadError({ retry }: { retry: () => void }) {
  const copy = homeCards[useLocale()], t = useMessages()
  return <div role="status" className={styles.state}>
    {copy.announcementError}
    <button type="button" onClick={retry}>{t('common.retry')}</button>
  </div>
}

function Filters({ initial, apply }: { initial: NoticeFilters; apply: (filters: NoticeFilters) => void }) {
  const copy = homeCards[useLocale()]
  const [draft, setDraft] = useState(initial)
  const invalid = draft.from && draft.to && draft.to < draft.from
  return <form className={styles.filters} role="search" onSubmit={event => {
    event.preventDefault()
    if (!invalid) apply({ ...draft, q: draft.q.trim() })
  }}>
    <div className={styles.keyword}>
      <input type="search" aria-label={copy.noticeKeyword} placeholder={copy.noticeKeyword} maxLength={100}
        value={draft.q} onChange={event => setDraft({ ...draft, q: event.target.value })} />
      <button type="submit" disabled={!!invalid}>{copy.noticeSearch}</button>
    </div>
    <div className={styles.dates}>
      <span>{copy.noticeDate}</span>
      <input type="date" min="1000-01-01" max="9999-12-31" aria-label={copy.noticeFrom} value={draft.from}
        onChange={event => setDraft({ ...draft, from: event.target.value })} />
      <span aria-hidden="true">–</span>
      <input type="date" min={draft.from || '1000-01-01'} max="9999-12-31" aria-label={copy.noticeTo}
        value={draft.to} onChange={event => setDraft({ ...draft, to: event.target.value })} />
      <button type="button" onClick={() => { setDraft(blank); apply(blank) }}>{copy.noticeReset}</button>
    </div>
    {invalid && <p role="alert">{copy.noticeRangeError}</p>}
  </form>
}

function Pager({ page, count, go }: { page: number; count: number; go: (page: number) => void }) {
  const copy = homeCards[useLocale()]
  const start = Math.max(0, Math.min(page - 2, count - 5))
  return <nav className={styles.pager} aria-label={copy.announcements}>
    <button type="button" aria-label={copy.previous} disabled={!page} onClick={() => go(page - 1)}>
      <svg aria-hidden="true" viewBox="0 0 20 20"><path d="m12 5-5 5 5 5" /></svg>
    </button>
    {Array.from({ length: Math.min(5, count) }, (_, i) => start + i).map(index =>
      <button type="button" key={index} aria-current={page === index ? 'page' : undefined}
        onClick={() => go(index)}>{index + 1}</button>)}
    <button type="button" aria-label={copy.next} disabled={page + 1 >= count} onClick={() => go(page + 1)}>
      <svg aria-hidden="true" viewBox="0 0 20 20"><path d="m8 5 5 5-5 5" /></svg>
    </button>
  </nav>
}

type Selection = Announcement | 'first' | 'last' | null
type Props = { initial: Announcement | null; close: (refresh: boolean) => void }

export default function AnnouncementDialog({ initial, close }: Props) {
  const copy = homeCards[useLocale()], t = useMessages()
  const ref = useHomeDialog()
  const [filters, setFilters] = useState(blank)
  const [page, setPage] = useState(0)
  const [selected, select] = useState<Selection>(initial)
  const changed = useRef(false)
  const rows = useRef<HTMLDivElement>(null)
  const article = useRef<HTMLElement>(null)
  const back = useRef<HTMLButtonElement>(null)
  const lastRead = useRef<number | undefined>(undefined)

  // Keep the page mounted while reading. A direct click starts both reads in parallel.
  const readPage = useCallback((signal: AbortSignal) => searchAnnouncements(filters, page, signal), [filters, page])
  const list = useCard(readPage)
  const result = list.data
  const reading = selected !== null
  const item = typeof selected === 'string' ? result?.items.at(selected === 'first' ? 0 : -1) : selected
  const id = item?.id
  const read = useMemo(() => id ? (signal: AbortSignal) => loadAnnouncement(id, signal) : null, [id])
  const { data, error, retry } = useCard(read)
  const stale = !!item && (data === null || (!!data && (data.title !== item.title || data.publishedAt !== item.publishedAt)))
  const filtered = !!(filters.q || filters.from || filters.to)

  // Resolve a page boundary once, so a later list refresh cannot silently switch the open post.
  if (typeof selected === 'string' && result) select(item ?? null)
  const reloadList = list.retry
  useEffect(() => {
    if (stale) {
      changed.current = true
      reloadList()
    }
  }, [stale, reloadList])

  useLayoutEffect(() => { rows.current?.scrollTo(0, 0) }, [page, filters])
  useLayoutEffect(() => {
    if (reading) {
      const entering = !lastRead.current
      article.current?.scrollTo(0, 0)
      if (id) lastRead.current = id
      if (entering || !ref.current?.querySelector('button:focus')) back.current?.focus({ preventScroll: true })
    } else if (lastRead.current) {
      rows.current?.querySelector<HTMLButtonElement>(`[data-post="${lastRead.current}"]`)?.focus()
      lastRead.current = undefined
    }
  }, [reading, id, ref])
  useLayoutEffect(() => {
    if (id && result) rows.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [id, result])

  function search(next: NoticeFilters) {
    setFilters(next)
    setPage(0)
    if (next === filters && !page) reloadList()
  }
  function go(page: number) {
    lastRead.current = undefined
    select(null)
    setPage(page)
  }
  function adjacent(direction: 'older' | 'newer') {
    const target = adjacentNotice(result, page, id, direction)
    const older = direction === 'older'
    const label = older ? copy.olderNotice : copy.newerNotice
    return <button type="button" disabled={!target} onClick={() => {
      if (!target) return
      setPage(target.page)
      select(target.item ?? target.edge)
    }}>
      <svg aria-hidden="true" viewBox="0 0 20 20"><path d={older ? 'm12 5-5 5 5 5' : 'm8 5 5 5-5 5'} /></svg>
      {label}
    </button>
  }

  const dismiss = () => close(changed.current || stale)
  const loading = t('common.loading')
  return <dialog className={styles.dialog} ref={ref} aria-labelledby="announcement-title"
    onCancel={event => { event.preventDefault(); dismiss() }}
    onClick={event => { if (event.target === event.currentTarget) dismiss() }}>
    <div className={styles.panel}>
      <header className={styles.header}>
        {reading ? <button ref={back} type="button" onClick={() => select(null)}>
          <svg aria-hidden="true" viewBox="0 0 20 20"><path d="m12 5-5 5 5 5" /></svg>
          {copy.noticeList}
        </button> : <h2 id="announcement-title">{copy.announcements}</h2>}
        <button type="button" aria-label={t('common.close')} onClick={dismiss}>
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12M6 18 18 6" /></svg>
        </button>
      </header>
      {reading && <>
        <article ref={article} className={styles.detail} aria-busy={!error && !list.error && data === undefined}>
          <h2 id="announcement-title" aria-live="polite">{data === null ? copy.missingAnnouncement :
            (data ?? item)?.title ?? (list.error ? copy.announcementError : <span className={styles.placeholder} aria-label={loading} />)}</h2>
          {data !== null && item && <div className={styles.meta}>
            <span>{copy.noticeNumber} {item.id}</span><Posted at={(data ?? item).publishedAt} />
          </div>}
          {error ? <LoadError retry={retry} /> : data ? <p>{data.content}</p>
            : data === undefined && !(list.error && !item) && <div className={styles.preview} role="status">
              <span className="sr-only">{loading}</span>
              <span className={styles.placeholder} /><span className={styles.placeholder} /><span className={styles.placeholder} />
            </div>}
        </article>
        <div className={styles.adjacent}>
          {adjacent('older')}{adjacent('newer')}
        </div>
      </>}
      <div hidden={reading}><Filters initial={filters} apply={search} /></div>
      <div className={styles.tableHead} aria-hidden="true">
        <span>No.</span><span>{copy.noticeTitle}</span><span>{copy.noticeDate}</span>
      </div>
      <div ref={rows} className={styles.rows} aria-busy={!result && !list.error}>
        {list.error ? <LoadError retry={reloadList} /> : !result ? <>
          <span role="status" className="sr-only">{loading}</span>
          <div aria-hidden="true">{Array.from({ length: noticePageSize }, (_, i) =>
            <div className={styles.skeletonRow} key={i}><span /><span /><span /></div>)}</div>
        </> : !result.items.length ? <div role="status" className={styles.state}>
          {filtered ? copy.noticeNoResults : copy.noAnnouncements}
        </div> : <ol aria-label={copy.announcements}>
          {result.items.map(post => <li key={post.id}>
            <button type="button" data-post={post.id} aria-current={id === post.id ? 'true' : undefined}
              onClick={() => { if (id === post.id) article.current?.scrollTo(0, 0); else select(post) }}>
              <span className={styles.number}>{post.id}</span>
              <span className={styles.subject} title={post.title}>{post.title}</span>
              <Posted at={post.publishedAt} />
            </button>
          </li>)}
        </ol>}
      </div>
      <div className={styles.pagination}>
        {result && result.totalPages > 1 && <Pager page={page} count={result.totalPages} go={go} />}
      </div>
    </div>
  </dialog>
}
