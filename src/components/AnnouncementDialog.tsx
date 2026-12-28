'use client'

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { loadAnnouncement, recordAnnouncementView, searchAnnouncements } from '../api/announcements'
import { useLocale, useMessages } from '../i18n/context'
import { homeCards } from '../i18n/homeCards'
import { adjacentNotice, announcementDate, noticeBlocks, noticePageSize, type NoticeDetail, type Announcement, type NoticeFilters } from '../lib/announcements'
import { historyRange } from '../lib/history'
import { HistoryDateIcon, HistoryDatePicker } from './HistoryDatePicker'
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

function Filters({ value, apply }: { value: NoticeFilters; apply: (filters: NoticeFilters) => void }) {
  const copy = homeCards[useLocale()]
  const [query, setQuery] = useState(value.q)
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const toggle = useRef<HTMLButtonElement>(null)
  const id = useId()
  const range = historyRange()
  const custom = !!value.from
  const byViews = value.sort === 'views'

  useEffect(() => {
    if (!open) return
    function outside(event: Event) {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [open])

  function closeDates() {
    setOpen(false)
    toggle.current?.focus({ preventScroll: true })
  }

  function filter(change: Partial<NoticeFilters>) {
    apply({ ...value, q: query.trim(), ...change })
  }

  return <>
    <form className={styles.keyword} role="search" onSubmit={event => {
      event.preventDefault()
      filter({})
    }}>
      <input type="search" aria-label={copy.noticeKeyword} placeholder={copy.noticeKeyword} maxLength={100}
        value={query} onChange={event => setQuery(event.target.value)} />
      <button type="submit">{copy.noticeSearch}</button>
    </form>
    <div className={styles.toolbar}>
      <button type="button" aria-pressed={!byViews} onClick={() => filter({ sort: undefined })}>{copy.noticeLatest}</button>
      <button type="button" aria-pressed={byViews} onClick={() => filter({ sort: 'views' })}>{copy.noticeViews}</button>
      <div ref={root} className={styles.dates} onKeyDown={event => {
        if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); closeDates() }
      }}>
        <button type="button" ref={toggle} aria-label={copy.noticeDates} title={copy.noticeDates} aria-pressed={custom}
          aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>
          <HistoryDateIcon open={open} />
        </button>
        {open && <div className={styles.calendar}>
          <HistoryDatePicker id={id} initialFrom={value.from || range.from} initialTo={value.to || range.to}
            onApply={(from, to) => { filter({ from, to }); closeDates() }} onClose={closeDates} />
        </div>}
      </div>
    </div>
    {custom && <div className={styles.applied}>
      <span>{value.from.replaceAll('-', '.')} – {value.to.replaceAll('-', '.')}</span>
      <button type="button" onClick={() => filter({ from: '', to: '' })}>{copy.noticeReset}</button>
    </div>}
  </>
}

function Body({ notice }: { notice: NoticeDetail }) {
  const sections: ReturnType<typeof noticeBlocks>[] = []
  for (const block of noticeBlocks(notice.content)) {
    if (!sections.length || block.type === 'heading') sections.push([])
    sections[sections.length - 1].push(block)
  }
  return <div className={styles.content} onContextMenu={event => {
    if (event.target instanceof HTMLImageElement) event.preventDefault()
  }}>
    {notice.image && <img className={styles.attachment} draggable={false} src={notice.image.src} alt={notice.image.alt} />}
    {sections.map((section, index) => {
      const last = section.at(-1)
      const card = last?.type === 'screenshot' && last.height > last.width * 0.8 && section.length > 1
      const blocks = section.map((block, i) => {
        if (block.type === 'heading') return <h3 key={i}>{block.text}</h3>
        if (block.type === 'screenshot') return <img key={i} className={styles.screenshot}
          src={block.src} alt={block.text} width={block.width / 2} height={block.height / 2}
          loading="lazy" decoding="async" draggable={false} />
        return <p key={i}>{block.text}</p>
      })
      return <div key={index} className={styles.section} data-card={card}>
        {card ? <><div className={styles.copy}>{blocks.slice(0, -1)}</div>{blocks.at(-1)}</> : blocks}
      </div>
    })}
  </div>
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
  const locale = useLocale(), copy = homeCards[locale], t = useMessages()
  const ref = useHomeDialog()
  const [filters, setFilters] = useState(blank)
  const [page, setPage] = useState(0)
  const [selected, select] = useState<Selection>(initial)
  const [collapsed, setCollapsed] = useState(initial !== null)
  const sidebarId = useId()
  const changed = useRef(false)
  const rows = useRef<HTMLDivElement>(null)
  const article = useRef<HTMLElement>(null)
  const heading = useRef<HTMLHeadingElement>(null)
  const [scrolledPast, setScrolledPast] = useState<number>()
  const back = useRef<HTMLButtonElement>(null)
  const lastRead = useRef<number | undefined>(undefined)
  // A dialog is only mounted when the visitor opens it on the client.
  const [wide, setWide] = useState(() => window.matchMedia('(min-width: 840px)').matches)
  useEffect(() => {
    const match = window.matchMedia('(min-width: 840px)')
    const update = () => setWide(match.matches)
    match.addEventListener('change', update)
    return () => match.removeEventListener('change', update)
  }, [])

  const readPage = useCallback((signal: AbortSignal) => searchAnnouncements(filters, page, locale, signal), [filters, page, locale])
  const list = useCard(readPage)
  const result = list.data
  const reading = wide || selected !== null
  const showList = wide ? !collapsed : !reading
  const item = typeof selected === 'string' ? result?.items.at(selected === 'first' ? 0 : -1)
    : selected ?? (wide ? result?.items[0] : undefined)
  const id = item?.id
  const read = useMemo(() => id ? (signal: AbortSignal) => loadAnnouncement(id, locale, signal) : null, [id, locale])
  const { data, error, retry } = useCard(read)
  const stale = !!item && (data === null || (!!data && (data.title !== item.title || data.publishedAt !== item.publishedAt)))
  const empty = !item && result?.items.length === 0
  const emptyMessage = filters.q || filters.from ? copy.noticeNoResults : copy.noAnnouncements

  useEffect(() => {
    if (data) void recordAnnouncementView(data.id)
  }, [data])

  // Resolve a page boundary once, so a later list refresh cannot silently switch the open post.
  if (typeof selected === 'string' && result) select(item ?? null)
  if (wide && !selected && item) select(item)
  const reloadList = list.retry
  useEffect(() => {
    if (stale) {
      changed.current = true
      reloadList()
    }
  }, [stale, reloadList])

  useLayoutEffect(() => { rows.current?.scrollTo(0, 0) }, [page, filters])
  useLayoutEffect(() => {
    article.current?.scrollTo(0, 0)
    if (wide) return
    if (reading) {
      if (!lastRead.current) back.current?.focus({ preventScroll: true })
      if (id) lastRead.current = id
    } else if (lastRead.current) {
      rows.current?.querySelector<HTMLButtonElement>(`[data-post="${lastRead.current}"]`)?.focus()
      lastRead.current = undefined
    }
  }, [wide, reading, id])
  useEffect(() => {
    const root = article.current, title = heading.current
    if (!id || !root || !title || !('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(entries => {
      setScrolledPast(entries.at(-1)?.isIntersecting ? undefined : id)
    }, { root })
    observer.observe(title)
    return () => observer.disconnect()
  }, [id, wide])
  useLayoutEffect(() => {
    if (id && result && wide && showList) rows.current?.querySelector('[aria-current="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [id, result, wide, showList])

  function go(next: number) {
    lastRead.current = undefined
    select(null)
    setPage(next)
  }
  function search(next: NoticeFilters) {
    setFilters(next)
    go(0)
  }

  function adjacent(direction: 'older' | 'newer') {
    const target = adjacentNotice(result, page, id, direction)
    const older = direction === 'older'
    const label = older ? copy.olderNotice : copy.newerNotice
    const missing = older ? copy.noOlder : copy.noNewer
    return <button type="button" disabled={!target} aria-label={label} onClick={() => {
      if (!target) return
      setPage(target.page)
      select(target.item ?? target.edge)
    }}>
      <svg aria-hidden="true" viewBox="0 0 20 20"><path d={older ? 'm5 8 5 5 5-5' : 'm5 12 5-5 5 5'} /></svg>
      <b>{label}</b>
      <span>{target?.item?.title ?? (target ? (older ? copy.openOlder : copy.openNewer) : result ? missing : '')}</span>
      {target?.item && <Posted at={target.item.publishedAt} />}
    </button>
  }

  const dismiss = () => close(changed.current || stale)
  const loading = t('common.loading')
  const waiting = !error && !empty && !(list.error && !item) && data === undefined
  const byViews = filters.sort === 'views'
  const views = data?.viewCount ?? item?.viewCount
  const toggleLabel = collapsed ? copy.expandNotices : copy.collapseNotices
  return <dialog className={styles.dialog} ref={ref} aria-labelledby="announcement-title"
    onCancel={event => { event.preventDefault(); dismiss() }}
    onClick={event => { if (event.target === event.currentTarget) dismiss() }}>
    <div className={styles.panel}>
      <header className={styles.header}>
        {!wide && reading ? <button id="announcement-title" ref={back} type="button" onClick={() => select(null)}>
          <svg aria-hidden="true" viewBox="0 0 20 20"><path d="m12 5-5 5 5 5" /></svg>
          {copy.noticeList}
        </button> : <div className={styles.heading}>
          {wide && <button type="button" aria-label={toggleLabel}
            aria-controls={sidebarId} aria-expanded={showList} onClick={() => setCollapsed(value => !value)}>
            <svg aria-hidden="true" viewBox="0 0 24 24">
              <path d="M4 6h9M4 12h9M4 18h9" />
              <path className={styles.chevron} d="m17 8 4 4-4 4" />
            </svg>
            <span className={styles.toggleLabel}>{toggleLabel}</span>
          </button>}
          <h2 id="announcement-title">{copy.announcements}</h2>
        </div>}
        {id && scrolledPast === id && data !== null && <span className={styles.runningTitle} aria-hidden="true">
          {(data ?? item)?.title}
        </span>}
        <button type="button" aria-label={t('common.close')} onClick={dismiss}>
          <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 6 12 12M6 18 18 6" /></svg>
        </button>
      </header>
      <div className={styles.workspace} data-list={showList}>
        <div className={styles.sidebar} id={sidebarId} hidden={!wide && !showList} inert={!showList} aria-hidden={!showList}>
          <Filters value={filters} apply={search} />
          <div className={styles.tableHead} aria-hidden="true">
            <span>No.</span><span>{copy.noticeTitle}</span><span>{byViews ? copy.views : copy.noticeDate}</span>
          </div>
          <div ref={rows} className={styles.rows} aria-busy={!result && !list.error}>
            {list.error ? <LoadError retry={reloadList} /> : !result ? <>
              <span role="status" className="sr-only">{loading}</span>
              <div aria-hidden="true">{Array.from({ length: noticePageSize }, (_, i) =>
                <div className={styles.skeletonRow} key={i}><span /><span /><span /></div>)}</div>
            </> : !result.items.length ? <div role="status" className={styles.state}>{emptyMessage}</div>
              : <ol aria-label={copy.announcements}>
                {result.items.map(post => <li key={post.id}>
                  <button type="button" data-post={post.id} aria-current={id === post.id ? 'true' : undefined}
                    onClick={() => { if (id === post.id) article.current?.scrollTo(0, 0); else select(post) }}>
                    <span className={styles.number}>{post.id}</span>
                    <span className={styles.subject} title={post.title}>{post.title}</span>
                    {byViews ? <span className={styles.count}>{post.viewCount?.toLocaleString() ?? '–'}</span>
                      : <Posted at={post.publishedAt} />}
                  </button>
                </li>)}
              </ol>}
          </div>
          <div className={styles.pagination}>
            {result && result.totalPages > 1 && <Pager page={page} count={result.totalPages} go={go} />}
          </div>
        </div>
        {reading && <div className={styles.reader}>
          <article ref={article} className={styles.detail} aria-busy={waiting} tabIndex={0}>
            {empty ? <div className={styles.state}>{emptyMessage}</div> : <>
              <h2 ref={heading} aria-live="polite">{data === null ? copy.missingAnnouncement :
                (data ?? item)?.title ?? (list.error ? copy.announcementError :
                  <span className={styles.placeholder} aria-label={loading} />)}</h2>
              {data !== null && item && <div className={styles.meta}>
                <span>No. {item.id}</span><Posted at={(data ?? item).publishedAt} />
                {views !== undefined && <span>{copy.views} {views.toLocaleString()}</span>}
              </div>}
              {error ? <LoadError retry={retry} /> : data ? <Body notice={data} />
                : waiting && <div className={styles.preview} role="status">
                  <span className="sr-only">{loading}</span>
                  <span className={styles.placeholder} /><span className={styles.placeholder} /><span className={styles.placeholder} />
                </div>}
            </>}
          </article>
          <div className={styles.adjacent}>
            {adjacent('older')}{adjacent('newer')}
          </div>
        </div>}
      </div>
    </div>
  </dialog>
}
