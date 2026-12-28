'use client'

import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { loadAnnouncement, searchAnnouncements } from '../api/announcements'
import { useLocale, useMessages } from '../i18n/context'
import { homeCards } from '../i18n/homeCards'
import type { Announcement, NoticeFilters } from '../lib/announcements'
import { useCard } from './useHomeCard'
import { useHomeDialog } from './useHomeDialog'
import styles from './AnnouncementDialog.module.css'

const blank: NoticeFilters = { q: '', from: '', to: '' }
const postedDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short' })

function Posted({ at }: { at: string }) {
  return <time dateTime={at}>{postedDate.format(new Date(at)).replaceAll('-', '.')}</time>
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

type Selection = { item: Announcement; refreshList?: () => void }

function AnnouncementList({ choose, hidden }: { choose: (selected: Selection) => void; hidden: boolean }) {
  const copy = homeCards[useLocale()], t = useMessages()
  const [filters, setFilters] = useState(blank)
  const [page, setPage] = useState(0)
  const read = useCallback((signal: AbortSignal) => searchAnnouncements(filters, page, signal), [filters, page])
  const { data, error, retry } = useCard(read)
  const rows = useRef<HTMLDivElement>(null)
  const previous = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => {
    if (!hidden && previous.current?.isConnected) previous.current.focus()
  }, [hidden])
  useLayoutEffect(() => { rows.current?.scrollTo(0, 0) }, [page, filters])
  function search(next: NoticeFilters) {
    setFilters(next)
    setPage(0)
    if (next === filters && !page) retry()
  }
  const filtered = !!(filters.q || filters.from || filters.to)
  return <div hidden={hidden} className={styles.list}>
    <Filters initial={filters} apply={search} />
    <div className={styles.tableHead} aria-hidden="true">
      <span>{copy.noticeNumber}</span><span>{copy.noticeTitle}</span><span>{copy.noticeDate}</span>
    </div>
    <div ref={rows} className={styles.rows} aria-busy={!data && !error}>
      {error ? <LoadError retry={retry} /> : !data ? <div role="status" className={styles.state}>{t('common.loading')}</div>
        : !data.items.length ? <div role="status" className={styles.state}>
          {filtered ? copy.noticeNoResults : copy.noAnnouncements}
        </div> : <ol>
          {data.items.map(item => <li key={item.id}>
            <button type="button" onClick={event => { previous.current = event.currentTarget; choose({ item, refreshList: retry }) }}>
              <span className={styles.number}>{item.id}</span>
              <span className={styles.subject} title={item.title}>{item.title}</span>
              <Posted at={item.publishedAt} />
            </button>
          </li>)}
        </ol>}
    </div>
    {data && data.totalPages > 0 && <Pager page={page} count={data.totalPages} go={setPage} />}
  </div>
}

type Props = { initial: Announcement | null; close: (refresh: boolean) => void }

export default function AnnouncementDialog({ initial, close }: Props) {
  const copy = homeCards[useLocale()], t = useMessages()
  const ref = useHomeDialog()
  const [selected, select] = useState<Selection | null>(initial && { item: initial })
  const [changed, setChanged] = useState(false)
  const item = selected?.item
  const back = useRef<HTMLButtonElement>(null)
  const read = useMemo(() => item ? (signal: AbortSignal) => loadAnnouncement(item.id, signal) : null, [item])
  const { data, error, retry } = useCard(read)
  const stale = !!item && (data === null || (!!data && data.title !== item.title))
  const dismiss = () => close(changed || stale)
  function showList() {
    if (stale) {
      setChanged(true)
      selected?.refreshList?.()
    }
    select(null)
  }
  useLayoutEffect(() => { if (item) back.current?.focus() }, [item])
  return <dialog className={styles.dialog} ref={ref} aria-labelledby="announcement-title"
    onCancel={event => { event.preventDefault(); dismiss() }}
    onClick={event => { if (event.target === event.currentTarget) dismiss() }}>
    <div className={styles.panel}>
      <header className={styles.header}>
        {item ? <button ref={back} type="button" onClick={showList}>
          <svg aria-hidden="true" viewBox="0 0 20 20"><path d="m12 5-5 5 5 5" /></svg>
          {copy.noticeList}
        </button> : <h2 id="announcement-title">{copy.announcements}</h2>}
        <button type="button" aria-label={t('common.close')} onClick={dismiss}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg>
        </button>
      </header>
      {(!selected || selected.refreshList) && <AnnouncementList choose={select} hidden={!!item} />}
      {item && <article className={styles.detail}>
        <h2 id="announcement-title">{data === null ? copy.missingAnnouncement : (data ?? item).title}</h2>
        {data !== null && <div className={styles.meta}>
          <span>{copy.noticeNumber} {item.id}</span><Posted at={(data ?? item).publishedAt} />
        </div>}
        {error ? <LoadError retry={retry} /> : data === undefined ? <p role="status">{t('common.loading')}</p>
          : data && <p>{data.content}</p>}
      </article>}
    </div>
  </dialog>
}
