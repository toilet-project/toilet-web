'use client'

import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import type { AuthProfile } from '../api/auth'
import { loadPopular, loadRanking } from '../api/homeRankings'
import { RANKING_CONSENT_CHANGED } from '../api/rankingConsent'
import { useLocale, useMessages } from '../i18n/context'
import { growthText } from '../i18n/growthText'
import { homeCards } from '../i18n/homeCards'
import { localizedPublicPath } from '../i18n/routes'
import { toiletDirectoryNames } from '../i18n/toiletTranslations'
import { growthRankFor, growthRanks } from '../lib/growth'
import type { NearbyPlaces } from '../lib/homeNearest'
import { placesPerPage, popularMetrics, rankRanges, type Metric, type RankItem, type RankRange } from '../lib/homeRankings'
import { formatDistance } from '../lib/mapListOrder'
import { HeaderIcon } from './HeaderIcon'
import { HomeMapLink } from './HomeMapLink'
import { HomeRankGuide } from './HomeRankGuide'
import { SiteHeader } from './SiteHeader'
import { RankIcon } from './growth/RankIcon'
import { useHomeLocation } from './useHomeLocation'
import styles from './HomeCards.module.css'

const Session = createContext<AuthProfile | null | undefined>(undefined)
const HomeRankingConsent = lazy(() => import('./HomeRankingConsent').then(module => ({ default: module.HomeRankingConsent })))

// Reuse the header's session check. In particular logout must remove the private row immediately.
export function HomeSession({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<AuthProfile | null>()
  return <Session.Provider value={profile}>
    <SiteHeader path="/" onSession={setProfile} />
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
  const retry = useCallback(() => refresh(n => n + 1), [])
  return { data: current?.data, error: current?.error, retry }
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

function Pager({ count, page, select, label }: { count: number; page: number; select: (page: number) => void; label: string }) {
  const copy = homeCards[useLocale()]
  const pages = Math.ceil(count / placesPerPage)
  if (pages <= 1) return null
  return <div className={styles.pager} role="group" aria-label={label}>
    <button type="button" disabled={!page} aria-label={copy.previous} onClick={() => select(page - 1)}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12 5-5 5 5 5" /></svg>
    </button>
    <span aria-live="polite"><b>{page + 1}</b> / {pages}</span>
    <button type="button" disabled={page + 1 >= pages} aria-label={copy.next} onClick={() => select(page + 1)}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m8 5 5 5-5 5" /></svg>
    </button>
  </div>
}

function NearbyPages({ result }: { result: NearbyPlaces }) {
  const [page, select] = useState(0)
  const t = useMessages(), copy = homeCards[useLocale()]
  const read = useCallback((signal: AbortSignal) => result.page(page, signal), [result, page])
  const { data, error, retry } = useCard(read)
  return <>
    {error ? <Notice message={copy.failed} retry={retry} /> : !data ? <Notice message={t('common.loading')} />
      : !data.length ? <Notice message={copy.empty} />
        : <ol start={page * placesPerPage + 1} className={styles.nearList} aria-label={t('map.nearest')}>
          {data.map(({ id, name, distance }, index) =>
            <PlaceRow key={id} id={id} index={page * placesPerPage + index} name={name}>
              <b>{formatDistance(distance)}</b>
            </PlaceRow>)}
        </ol>}
    <Pager count={result.count} page={page} select={select} label={copy.nearest} />
  </>
}

function Nearest({ location }: { location: Location }) {
  const locale = useLocale(), t = useMessages(), copy = homeCards[locale]
  const { coordinates, status, request } = location
  const read = useCallback(async (signal: AbortSignal) => {
    if (!coordinates) return null
    const { findNearestToilets } = await import('../lib/homeNearest')
    return findNearestToilets(coordinates, locale, signal)
  }, [coordinates, locale])
  const { data, error, retry } = useCard(coordinates && read)
  const waiting = status === 'locating' || (status === 'ready' && !error && !data)
  const hint = status === 'ready' ? (error ? copy.failed : data ? copy.noNearby : t('common.loading')) : copy[status]
  const map = localizedPublicPath('/map', locale)!
  return <section id="home-nearest" aria-labelledby="nearest-title" className={styles.nearest}>
    <h2 id="nearest-title"><LocateIcon />{copy.nearest}</h2>
    {data?.count ? <>
      <p className={styles.nearCaption}>{t('map.nearest')} {t('map.straightLine')}</p>
      <NearbyPages result={data} />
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
  const [page, setPage] = useState(0)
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
  const rows = data?.rows[metric] ?? []
  const current = rows.length > page * placesPerPage ? page : 0
  const start = current * placesPerPage
  return <section id="home-popular" aria-labelledby="popular-title">
    <h2 id="popular-title">
      <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m3 17 7-7 4 4 7-8m-7 0h7v7" /></svg>
      {copy.popular}
    </h2>
    <div className={styles.tabs} role="group" aria-labelledby="popular-title">
      {popularMetrics.map(key => <button type="button" aria-pressed={metric === key} key={key}
        onClick={() => { select(key); setPage(0) }}>{copy[key]}</button>)}
    </div>
    {!coordinates ? <div className={styles.notice}>
      <span className={styles.pin}><HeaderIcon name="map" /></span>
      <p>{location.status === 'locating' ? copy.locating : copy.district}</p>
      {location.status !== 'locating' && <a href={localizedPublicPath('/regions', locale)!}>{copy.regions} →</a>}
    </div> : error ? <Notice message={copy.failed} retry={retry} />
      : !data ? <Notice message={data === null ? copy.noDistrict : t('common.loading')} />
        : <>
          <div className={styles.caption}><span>{data.area}</span>{metric === 'views' && <span>{copy.days}</span>}</div>
          {rows.length ? <ol start={start + 1} aria-label={copy[metric]}>
            {rows.slice(start, start + placesPerPage).map((item, index) => {
              const translations = Object.fromEntries(Object.entries(item.translations)
                .map(([code, name]) => [code, { name, roadAddress: null, jibunAddress: null }]))
              const { name } = toiletDirectoryNames({ name: item.name, translations }, locale)
              return <PlaceRow key={item.id} id={item.id} index={start + index} name={name}>
                {metric === 'reviews' && item.rating != null && <small>★ {item.rating.toFixed(1)}</small>}
                <b>{item.count.toLocaleString(locale)}</b>
              </PlaceRow>
            })}
          </ol> : <Notice message={copy.empty} />}
          <Pager count={rows.length} page={current} select={setPage} label={copy.popular} />
        </>}
  </section>
}

function Member({ item }: { item: RankItem }) {
  const locale = useLocale(), copy = homeCards[locale]
  const tier = growthRankFor(item.level)
  const name = growthText(locale).ranks[growthRanks.indexOf(tier)]
  return <li className={styles.member} data-me={item.isMe} data-top={item.rank <= 3}>
    <span className={styles.order}>{item.rank}</span>
    <RankIcon rank={tier.key} size={24} decorative />
    <bdi className={styles.name} title={item.nickname}>{item.nickname === '사용자' ? copy.member : item.nickname}</bdi>
    {item.isMe && <em>{copy.me}</em>}
    <span className={styles.tier}>{name}</span>
    <b>Lv.{item.level}</b>
  </li>
}

function Ranking() {
  const profile = useContext(Session)
  const [range, select] = useState<RankRange>('1-10')
  const [limitedPreview, setLimitedPreview] = useState(false)
  const locale = useLocale(), copy = homeCards[locale], t = useMessages()
  const owner = profile?.userId
  const requestedRange = limitedPreview ? '1-10' : range
  const read = useCallback(async (signal: AbortSignal) => {
    const result = await loadRanking(!!owner, requestedRange, signal)
    // The anonymous preview has no lower ranges. Keep the current public rows
    // mounted across tab changes instead of requesting the same ten again.
    if (!signal.aborted) setLimitedPreview(result.preview)
    return result
  }, [owner, requestedRange])
  const { data, error, retry } = useCard(profile === undefined ? null : read)
  useEffect(() => {
    if (!owner) return
    window.addEventListener(RANKING_CONSENT_CHANGED, retry)
    return () => window.removeEventListener(RANKING_CONSENT_CHANGED, retry)
  }, [owner, retry])
  return <section id="home-ranking" aria-labelledby="ranking-title">
    <div className={styles.rankTitle}>
      <h2 id="ranking-title"><HeaderIcon name="achievements" />{copy.ranking}</h2>
      <HomeRankGuide />
    </div>
    <div className={styles.tabs} role="group" aria-labelledby="ranking-title">
      {rankRanges.map(key => <button key={key} type="button" aria-pressed={range === key}
        onClick={() => select(key)}>{key.replace('-', '–')}{copy.rangeSuffix}</button>)}
    </div>
    {error ? <Notice message={copy.failed} retry={retry} /> : !data ? <Notice message={t('common.loading')} />
      : data.preview && range !== '1-10' ? <Notice message={copy.publicOnly} />
      : !data.items.length && !data.me ? <Notice message={copy.empty} />
        : <>
          {data.items.length ? <ol key={range} className={styles.members} tabIndex={0} aria-labelledby="ranking-title">
            {data.items.map((item, index) => <Member key={index} item={item} />)}
          </ol> : <Notice message={copy.empty} />}
          {data.me && <ol className={styles.own} aria-label={copy.me}><Member item={data.me} /></ol>}
        </>}
    {profile?.rankingConsentPending && <Suspense fallback={null}>
      <HomeRankingConsent key={profile.userId} displayName={profile.displayName} />
    </Suspense>}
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
