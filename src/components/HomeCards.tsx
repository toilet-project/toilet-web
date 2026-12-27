'use client'

import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { loadPopular, loadRanking } from '../api/homeRankings'
import { useLocale, useMessages } from '../i18n/context'
import { growthText } from '../i18n/growthText'
import { homeCards } from '../i18n/homeCards'
import { localizedPublicPath } from '../i18n/routes'
import { toiletDirectoryNames } from '../i18n/toiletTranslations'
import { growthRankFor, growthRanks } from '../lib/growth'
import { popularMetrics, type Metric, type RankItem } from '../lib/homeRankings'
import { formatDistance } from '../lib/mapListOrder'
import { HeaderIcon } from './HeaderIcon'
import { HomeMapLink } from './HomeMapLink'
import { SiteHeader } from './SiteHeader'
import { RankIcon } from './growth/RankIcon'
import { useHomeLocation } from './useHomeLocation'
import styles from './HomeCards.module.css'

const Session = createContext<boolean | null>(null)

// Reuse the header's session check. In particular logout must remove the private row immediately.
export function HomeSession({ children }: { children: ReactNode }) {
  const [signedIn, setSignedIn] = useState<boolean | null>(null)
  return <Session.Provider value={signedIn}>
    <SiteHeader path="/" onSession={setSignedIn} />
    {children}
  </Session.Provider>
}

type Location = ReturnType<typeof useHomeLocation>
type Read<T> = (signal: AbortSignal) => Promise<T>

function useCard<T>(read: Read<T> | null) {
  const [version, refresh] = useState(0)
  const [result, setResult] = useState<{ read: Read<T>; version: number; data?: T; error?: true }>()
  useEffect(() => {
    if (!read) return
    const controller = new AbortController()
    read(controller.signal).then(data => {
      if (!controller.signal.aborted) setResult({ read, version, data })
    }).catch(() => {
      if (!controller.signal.aborted) setResult({ read, version, error: true })
    })
    return () => controller.abort()
  }, [read, version])
  const current = read && result?.read === read && result.version === version ? result : null
  return { data: current?.data, error: current?.error, retry: () => refresh(n => n + 1) }
}

function LocateIcon() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="7.5" />
    <circle cx="12" cy="12" r="2.5" fill="currentColor" /><path d="M12 1v3.5m0 15V23M1 12h3.5m15 0H23" /></svg>
}

function Notice({ message, retry }: { message: string; retry?: () => void }) {
  const t = useMessages()
  return <div className={styles.notice} role="status">
    <p>{message}</p>
    {retry && <button type="button" onClick={retry}>{t('common.retry')}</button>}
  </div>
}

function PlaceRow({ id, index, name, children }: { id: number; index: number; name: string; children: ReactNode }) {
  const locale = useLocale()
  return <li>
    <HomeMapLink href={localizedPublicPath('/toilet/' + id, locale)!} className={styles.place}>
      <span className={styles.order}>{index + 1}</span>
      <span title={name} className={styles.name}>{name}</span>
      {children}
    </HomeMapLink>
  </li>
}

function Nearest({ location }: { location: Location }) {
  const locale = useLocale(), t = useMessages(), copy = homeCards[locale]
  const { coordinates, status, request } = location
  const read = useCallback(async (signal: AbortSignal) => {
    if (!coordinates) return []
    const { findNearestToilets } = await import('../lib/homeNearest')
    return findNearestToilets(coordinates, locale, signal)
  }, [coordinates, locale])
  const { data, error, retry } = useCard(coordinates && read)
  const waiting = status === 'locating' || (status === 'ready' && !error && !data)
  const hint = status === 'ready' ? (error ? copy.failed : data ? copy.noNearby : t('common.loading')) : copy[status]
  const map = localizedPublicPath('/map', locale)!
  return <section id="home-nearest" aria-labelledby="nearest-title" className={styles.nearest}>
    <h2 id="nearest-title"><LocateIcon />{copy.nearest}</h2>
    {data?.length ? <>
      <p className={styles.nearCaption}>{t('map.nearest')} {t('map.straightLine')}</p>
      <ol className={styles.nearList} aria-label={t('map.nearest')}>
        {data.map(({ id, name, distance }, index) =>
          <PlaceRow key={id} id={id} index={index} name={name}>
            <b>{formatDistance(distance)}</b>
          </PlaceRow>)}
      </ol>
      <HomeMapLink href={map + '?nearby=1'} className={styles.cta}>
        <HeaderIcon name="regions" />{copy.detail}
      </HomeMapLink>
    </> : <>
      <Notice message={hint} />
      {status === 'denied' || status === 'unsupported' || data
        ? <HomeMapLink href={map} className={styles.cta}><HeaderIcon name="regions" />{copy.map}</HomeMapLink>
        : <button className={styles.cta} type="button" disabled={waiting} onClick={error ? retry : request}>
          <LocateIcon />{error || status === 'unavailable' ? t('common.retry') : copy.locate}
        </button>}
    </>}
  </section>
}

function Popular({ location }: { location: Location }) {
  const locale = useLocale(), t = useMessages(), copy = homeCards[locale]
  const [metric, select] = useState<Metric>('views')
  const { coordinates } = location
  const read = useCallback(async (signal: AbortSignal) => {
    if (!coordinates) return null
    const { districtAt, regionName, getProvince } = await import('../lib/regions')
    signal.throwIfAborted()
    const district = districtAt(coordinates.longitude, coordinates.latitude)
    if (!district) return null
    const province = getProvince(district.provinceCode)
    const area = [province && regionName(province, locale), regionName(district, locale)].filter(Boolean).join(' ')
    return { area, rows: await loadPopular(district.code, signal) }
  }, [coordinates, locale])
  const { data, error, retry } = useCard(coordinates && read)
  const rows = data?.rows[metric]
  return <section id="home-popular" aria-labelledby="popular-title">
    <h2 id="popular-title">
      <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m3 17 7-7 4 4 7-8m-7 0h7v7" /></svg>
      {copy.popular}
    </h2>
    <div className={styles.tabs} role="group" aria-labelledby="popular-title">
      {popularMetrics.map(key => <button type="button" aria-pressed={metric === key} key={key}
        onClick={() => select(key)}>{copy[key]}</button>)}
    </div>
    {!coordinates ? <div className={styles.notice}>
      <span className={styles.pin}><HeaderIcon name="map" /></span>
      <p>{location.status === 'locating' ? copy.locating : copy.district}</p>
      {location.status !== 'locating' && <a href={localizedPublicPath('/regions', locale)!}>{copy.regions} →</a>}
    </div> : error ? <Notice message={copy.failed} retry={retry} />
      : !data ? <Notice message={data === null ? copy.noDistrict : t('common.loading')} />
        : <>
          <div className={styles.caption}><span>{data.area}</span>{metric === 'views' && <span>{copy.days}</span>}</div>
          {rows?.length ? <ol aria-label={copy[metric]}>
            {rows.map((item, index) => {
              const translations = Object.fromEntries(Object.entries(item.translations)
                .map(([code, name]) => [code, { name, roadAddress: null, jibunAddress: null }]))
              const { name } = toiletDirectoryNames({ name: item.name, translations }, locale)
              return <PlaceRow key={item.id} id={item.id} index={index} name={name}>
                {metric === 'reviews' && item.rating != null && <small>★ {item.rating.toFixed(1)}</small>}
                <b>{item.count.toLocaleString(locale)}</b>
              </PlaceRow>
            })}
          </ol> : <Notice message={copy.empty} />}
        </>}
  </section>
}

function Member({ item }: { item: RankItem }) {
  const locale = useLocale(), copy = homeCards[locale]
  const tier = growthRankFor(item.level)
  const name = growthText(locale).ranks[growthRanks.indexOf(tier)]
  return <li className={styles.member} data-me={item.isMe}>
    <span className={styles.order}>{item.rank}</span>
    <RankIcon rank={tier.key} size={28} decorative />
    <span className={styles.name}>{item.nickname === '사용자' ? copy.member : item.nickname}</span>
    {item.isMe && <em>{copy.me}</em>}
    <span className={styles.tier}>{name}</span>
    <b>Lv.{item.level}</b>
  </li>
}

function Ranking() {
  const signedIn = useContext(Session)
  const locale = useLocale(), copy = homeCards[locale], t = useMessages()
  const read = useCallback((signal: AbortSignal) => loadRanking(signedIn === true, signal), [signedIn])
  const { data, error, retry } = useCard(signedIn === null ? null : read)
  return <section id="home-ranking" aria-labelledby="ranking-title">
    <div className={styles.rankTitle}>
      <h2 id="ranking-title"><HeaderIcon name="achievements" />{copy.ranking}</h2>
      <a href={localizedPublicPath('/growth/ranks', locale)!}>{copy.guide} ›</a>
    </div>
    {error ? <Notice message={copy.failed} retry={retry} /> : !data ? <Notice message={t('common.loading')} />
      : !data.items.length && !data.me ? <Notice message={copy.empty} />
        : <>
          <ol className={styles.members}>
            {data.items.map((item, index) => <Member key={index} item={item} />)}
            {data.me && <Member item={data.me} />}
          </ol>
          {signedIn && data.preview && <small className={styles.note}>{copy.publicOnly}</small>}
        </>}
  </section>
}

export function HomeCards() {
  const location = useHomeLocation()
  return <div className={styles.cards}>
    <Nearest location={location} />
    <Popular location={location} />
    <Ranking />
  </div>
}
