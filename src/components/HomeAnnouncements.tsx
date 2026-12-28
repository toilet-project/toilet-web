'use client'

import { lazy, Suspense, useState } from 'react'
import { createPortal } from 'react-dom'
import { loadAnnouncements } from '../api/announcements'
import { useLocale, useMessages } from '../i18n/context'
import { homeCards } from '../i18n/homeCards'
import { announcementDate, type Announcement } from '../lib/announcements'
import { useCard } from './useHomeCard'
import { HomeListHeader } from './HomeList'
import list from './HomeList.module.css'
import styles from './HomeAnnouncements.module.css'

const AnnouncementDialog = lazy(() => import('./AnnouncementDialog'))
const visibleRows = 4

export function HomeAnnouncements() {
  const copy = homeCards[useLocale()], t = useMessages()
  const [opened, setOpened] = useState<{ item: Announcement | null } | null>(null)
  const { data, error, retry } = useCard(loadAnnouncements)
  return <article id="home-announcements" aria-labelledby="announcements-title" className={`${styles.card} ${list.list}`} aria-busy={!data && !error}>
    <header className={styles.header}>
      <h2 id="announcements-title">
        <svg aria-hidden="true" viewBox="0 0 24 24">
          <path d="M14 5.5 19 3v16l-5-2.5-6-1.5H5a3 3 0 0 1-3-3v-2a3 3 0 0 1 3-3h3l6-1.5ZM8 7v8m-3 0 1.5 6h4l-2-6M22 9v4" />
        </svg>
        {copy.announcements}
      </h2>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpened({ item: null })}>
        {copy.allNotices}<svg viewBox="0 0 20 20" aria-hidden="true"><path d="m8 5 5 5-5 5" /></svg>
      </button>
    </header>
    <HomeListHeader subject={copy.noticeContent} value={copy.noticeShortDate} />
    {error ? <div role="status" className={styles.state}>
      {copy.announcementError}
      <button type="button" onClick={retry}>{t('common.retry')}</button>
    </div> : data?.length === 0 ? <div className={styles.state} role="status">{copy.noAnnouncements}</div> : <>
      {!data && <span className="sr-only" role="status">{t('common.loading')}</span>}
      <ul className={`${styles.rows} ${list.rows}`} aria-hidden={data ? undefined : true}>
        {Array.from({ length: visibleRows }, (_, index) => {
          const item = data?.[index]
          return item ? <li key={item.id}>
            <button type="button" aria-haspopup="dialog" onClick={() => setOpened({ item })}>
              <span>{item.id}</span>
              <span className={styles.title} title={item.title}>{item.title}</span>
              <time dateTime={item.publishedAt}>{announcementDate(item.publishedAt).slice(5)}</time>
            </button>
          </li> : <li key={'slot-' + index} aria-hidden="true" className={data ? undefined : list.loading}>
            {!data && <span />}
          </li>
        })}
      </ul>
    </>}
    {opened && createPortal(<Suspense fallback={<span role="status" className="sr-only">{t('common.loading')}</span>}>
      <AnnouncementDialog initial={opened.item} close={refresh => {
        setOpened(null)
        if (refresh) retry()
      }} />
    </Suspense>, document.body)}
  </article>
}
