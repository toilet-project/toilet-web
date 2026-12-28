'use client'

import { useCallback, useState } from 'react'
import { createPortal } from 'react-dom'
import { loadAnnouncement, loadAnnouncements } from '../api/announcements'
import { useLocale, useMessages } from '../i18n/context'
import { homeCards } from '../i18n/homeCards'
import type { Announcement } from '../lib/announcements'
import { useCard } from './useHomeCard'
import { useHomeDialog } from './useHomeDialog'
import styles from './HomeAnnouncements.module.css'

const koreanDate = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', dateStyle: 'short' })

function Posted({ at, full = false }: { at: string; full?: boolean }) {
  const date = koreanDate.format(new Date(at)).replaceAll('-', '.')
  return <time dateTime={at} title={date}>{full ? date : date.slice(5)}</time>
}

function LoadError({ retry }: { retry: () => void }) {
  const copy = homeCards[useLocale()], t = useMessages()
  return <div role="status" className={styles.state}>
    {copy.announcementError}
    <button type="button" onClick={retry}>{t('common.retry')}</button>
  </div>
}

function AnnouncementDialog({ item, close }: { item: Announcement; close: (refresh: boolean) => void }) {
  const copy = homeCards[useLocale()], t = useMessages()
  const ref = useHomeDialog()
  const read = useCallback((signal: AbortSignal) => loadAnnouncement(item.id, signal), [item.id])
  const { data, error, retry } = useCard(read)
  const dismiss = () => close(data === null || (!!data && data.title !== item.title))
  return <dialog className={styles.dialog} ref={ref} aria-labelledby="announcement-title"
    onCancel={event => { event.preventDefault(); dismiss() }}
    onClick={event => { if (event.target === event.currentTarget) dismiss() }}>
    <div>
      <header>
        {copy.announcements}
        <button type="button" aria-label={t('common.close')} onClick={dismiss}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg>
        </button>
      </header>
      <h2 id="announcement-title">{data === null ? copy.missingAnnouncement : (data ?? item).title}</h2>
      {data !== null && <Posted at={(data ?? item).publishedAt} full />}
      {error ? <LoadError retry={retry} /> : data === undefined ? <p role="status">{t('common.loading')}</p>
        : data && <p>{data.content}</p>}
    </div>
  </dialog>
}

export function HomeAnnouncements() {
  const copy = homeCards[useLocale()], t = useMessages()
  const [selected, select] = useState<Announcement | null>(null)
  const { data, error, retry } = useCard(loadAnnouncements)
  return <article id="home-announcements" aria-labelledby="announcements-title" className={styles.card} aria-busy={!data && !error}>
    <h2 id="announcements-title">
      <svg aria-hidden="true" viewBox="0 0 24 24">
        <path d="M14 5.5 19 3v16l-5-2.5-6-1.5H5a3 3 0 0 1-3-3v-2a3 3 0 0 1 3-3h3l6-1.5ZM8 7v8m-3 0 1.5 6h4l-2-6M22 9v4" />
      </svg>
      {copy.announcements}
    </h2>
    {error ? <LoadError retry={retry} /> : !data ? <>
      <span className="sr-only" role="status">{t('common.loading')}</span>
      <div className={styles.loading} aria-hidden="true"><span /><span /><span /><span /></div>
    </> : !data.length ? <div className={styles.state} role="status">{copy.noAnnouncements}</div>
      : <ul>{data.map(item => <li key={item.id}>
        <button type="button" aria-haspopup="dialog" onClick={() => select(item)}>
          <span title={item.title}>{item.title}</span>
          <Posted at={item.publishedAt} />
        </button>
      </li>)}</ul>}
    {selected && createPortal(<AnnouncementDialog item={selected} close={refresh => {
      select(null)
      if (refresh) retry()
    }} />, document.body)}
  </article>
}
