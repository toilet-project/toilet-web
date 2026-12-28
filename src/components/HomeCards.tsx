'use client'

import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import Link from 'next/link'
import { useSessionProfile } from '../lib/useSessionProfile'
import { homePreview, loadPopular, loadRanking } from '../api/homeRankings'
import { createHomeFeed } from '../lib/homeFeed'
import { clearRecentNearest, createNearestLookup } from '../lib/homeNearest'
import { discardHomeViewport } from '../lib/homeStartup'
import { clearAnonymousRanking, clearDistrict, restoreAnonymousRanking, restoreDistrict,
  saveAnonymousRanking, saveDistrict } from '../lib/homePublicCache'
import { RANKING_CONSENT_CHANGED, rankingChanges } from '../api/rankingConsent'
import { browserSession } from '../lib/browserSession'
import { useLocale, useMessages } from '../i18n/context'
import { growthText } from '../i18n/growthText'
import { homeCards } from '../i18n/homeCards'
import { localizedPublicPath } from '../i18n/routes'
import { toiletDirectoryNames } from '../i18n/toiletTranslations'
import { growthRankFor, growthRanks } from '../lib/growth'
import { districtLabel, popularMetrics, popularPerPage, rankRanges, type Metric, type RankItem, type RankRange } from '../lib/homeRankings'
import { formatDistance } from '../lib/mapListOrder'
import { HeaderIcon } from './HeaderIcon'
import { HomeMapLink } from './HomeMapLink'
import { HomeRankGuide } from './HomeRankGuide'
import { HomePromotion } from './HomePromotion'
import { DistrictBadge } from './DistrictBadge'
import { HomeListHeader } from './HomeList'
import list from './HomeList.module.css'
import { HomeAnnouncements } from './HomeAnnouncements'
import { useCard } from './useHomeCard'
import { HomeLocationBar } from './HomeLocationBar'
import { RankIcon } from './growth/RankIcon'
import { ReviewIcon } from './reviews/ReviewIcon'
import { useHomeLocation } from './useHomeLocation'
import styles from './HomeCards.module.css'

const HomeRankingConsent = lazy(() => import('./HomeRankingConsent').then(module => ({ default: module.HomeRankingConsent })))

type Location = ReturnType<typeof useHomeLocation>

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

const loadingLists = {
  nearest: { className: styles.nearList, rows: 3 },
  popular: { className: list.rows, rows: popularPerPage },
  ranking: { className: styles.members, rows: 7 },
}

function ListSkeleton({ kind }: { kind: keyof typeof loadingLists }) {
  const t = useMessages()
  const { className, rows } = loadingLists[kind]
  return <>
    <span className="sr-only" role="status">{t('common.loading')}</span>
    <ol aria-hidden="true" data-skeleton={kind} className={className}>
      {Array.from({ length: rows }, (_, i) => kind === 'ranking'
        ? <li key={i} className={styles.member}>
          <span className={styles.order} /><span className={styles.avatar} /><span className={styles.name} />
          <span className={styles.tier} /><span className={styles.value} />
        </li>
        : <li key={i}>
          <div className={styles.place}>
            <span className={styles.order} /><span className={styles.name} /><span className={styles.value} />
            {kind === 'nearest' && <span className={styles.arrow} />}
          </div>
        </li>)}
    </ol>
    {kind === 'popular' && <div className={styles.pager} aria-hidden="true">
      <span className={styles.avatar} /><span className={styles.value} /><span className={styles.avatar} />
    </div>}
  </>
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

function PopularPager({ count, page, select }: { count: number; page: number; select: (page: number) => void }) {
  const copy = homeCards[useLocale()]
  const pages = Math.ceil(count / popularPerPage)
  if (pages <= 1) return null
  return <div className={styles.pager} role="group" aria-label={copy.popular}>
    <button type="button" disabled={!page} aria-label={copy.previous} onClick={() => select(page - 1)}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12 5-5 5 5 5" /></svg>
    </button>
    <span aria-live="polite"><b>{page + 1}</b> / {pages}</span>
    <button type="button" disabled={page + 1 >= pages} aria-label={copy.next} onClick={() => select(page + 1)}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m8 5 5 5-5 5" /></svg>
    </button>
  </div>
}

function Nearest({ location }: { location: Location }) {
  const locale = useLocale(), t = useMessages(), copy = homeCards[locale]
  const { coordinates, status, request } = location
  const lookup = useRef<ReturnType<typeof createNearestLookup> | null>(null)
  useEffect(() => () => lookup.current?.release(), [])
  useEffect(() => {
    if (status === 'denied' || status === 'prompt' || status === 'unsupported') {
      discardHomeViewport()
      if (lookup.current) lookup.current.clear()
      else clearRecentNearest()
    }
  }, [status])
  const read = useCallback(async (signal: AbortSignal) => {
    if (!coordinates) return null
    signal.throwIfAborted()
    lookup.current ??= createNearestLookup()
    return lookup.current.find(coordinates, locale, signal)
  }, [coordinates, locale])
  const { data, error, retry } = useCard(coordinates && read)
  const orderLabel = t(status === 'ready' && location.selected ? 'map.nearestPoint' : 'map.nearest')
  const waiting = location.pending || (status === 'ready' && !error && !data)
  const hint = status === 'ready' ? (error ? copy.failed : copy.noNearby) : status === 'checking' ? copy.locating : copy[status]
  const map = localizedPublicPath('/map', locale)!
  return <section id="home-nearest" aria-labelledby="nearest-title" aria-busy={waiting} className={styles.nearest}>
    <h2 id="nearest-title"><ReviewIcon name="siren" />{copy.nearest}</h2>
    {waiting || data?.length ? <>
      <p className={styles.nearCaption}>{orderLabel} {t('map.straightLine')}</p>
      {waiting ? <ListSkeleton kind="nearest" /> : <ol className={styles.nearList} aria-label={orderLabel}>
        {data?.map(({ id, name, distance }, index) =>
          <PlaceRow key={id} id={id} index={index} name={name}>
            <b>{formatDistance(distance)}</b>
            <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m9 5 7 7-7 7" /></svg>
          </PlaceRow>)}
      </ol>}
    </> : <>
      <Notice message={hint} />
      {status === 'denied' || status === 'unsupported' || data
        ? <HomeMapLink href={map} className={styles.cta}><HeaderIcon name="regions" />{copy.map}</HomeMapLink>
        : <button className={styles.cta} type="button" onClick={error ? retry : request}>
          <LocateIcon />{error || status === 'unavailable' ? t('common.retry') : copy.locate}
        </button>}
    </>}
  </section>
}

function useDistrict({ coordinates, status }: Location) {
  const locale = useLocale()
  const read = useCallback(() => import('../lib/regions'), [])
  const { data: regions, error, retry } = useCard(coordinates || status === 'locating' ? read : null)
  const data = useMemo(() => {
    if (!coordinates || !regions) return undefined
    const { districtAt, regionName, getProvince } = regions
    const district = districtAt(coordinates.longitude, coordinates.latitude)
    if (!district) return null
    const province = getProvince(district.provinceCode)
    const name = regionName(district, locale)
    const parent = province && regionName(province, locale)
    return { code: district.code, label: districtLabel(name), area: parent && parent !== name ? `${parent} ${name}` : name }
  }, [coordinates, regions, locale])
  return { data, error, retry }
}

const publicRanks = new Map(rankRanges.map(range => [range, createHomeFeed(async signal => {
  const result = await loadRanking(false, range, signal)
  signal.throwIfAborted()
  if (result.value.preview) saveAnonymousRanking(result.value, result.expiresAt)
  return result
})]))
// Public rows may outlive a home mount. Forget them even if the change came from
// an account page or another tab while the ranking card was not on screen.
if (typeof window !== 'undefined') {
  if (homePreview()) publicRanks.get('1-10')!.restore(restoreAnonymousRanking())
  const forget = () => {
    clearAnonymousRanking()
    publicRanks.forEach(feed => feed.invalidate())
  }
  window.addEventListener(RANKING_CONSENT_CHANGED, forget)
  rankingChanges()?.addEventListener('message', forget)
  let previous = browserSession.profile()
  browserSession.subscribe(() => {
    const current = browserSession.profile()
    if (previous && (previous.userId !== current?.userId || previous.displayName !== current.displayName ||
      previous.status !== current.status || previous.consentRequired !== current.consentRequired)) forget()
    previous = current
  })
}
function createPopular(code: string) {
  return createHomeFeed(async signal => {
    const result = await loadPopular(code, signal)
    signal.throwIfAborted()
    saveDistrict(code, result.value, result.expiresAt)
    return result
  })
}
// Keep only the most recent public district feed. A mount must first resolve
// coordinates again before it can select the same district.
let recentDistrict: { code: string; feed: ReturnType<typeof createPopular> } | undefined
let forgetDistrict: ReturnType<typeof setTimeout> | undefined
const noFeed = () => () => {}
const noData = () => undefined

function usePopularFeed(code?: string) {
  const feed = useMemo(() => {
    if (!code) return null
    return recentDistrict?.code === code ? recentDistrict.feed : createPopular(code)
  }, [code])
  useEffect(() => {
    if (!feed || !code) return
    clearTimeout(forgetDistrict)
    feed.restore(restoreDistrict(code))
    recentDistrict = { code, feed }
    return () => {
      forgetDistrict = setTimeout(() => { recentDistrict = undefined }, 60_000)
    }
  }, [code, feed])
  const snapshot = useSyncExternalStore(feed?.subscribe ?? noFeed, feed?.getSnapshot ?? noData, noData)
  return { ...snapshot, retry: feed?.invalidate }
}

function Popular({ location, district }: { location: Location; district: ReturnType<typeof useDistrict> }) {
  const locale = useLocale(), copy = homeCards[locale]
  const [metric, select] = useState<Metric>('views')
  const [page, setPage] = useState(0)
  const code = district.data?.code
  const { data, error, retry } = usePopularFeed(code)
  useEffect(() => {
    if (location.status === 'denied' || location.status === 'prompt' || location.status === 'unsupported') {
      clearDistrict()
      recentDistrict?.feed.invalidate()
      recentDistrict = undefined
    }
  }, [location.status])
  const rows = data?.[metric] ?? []
  const current = rows.length > page * popularPerPage ? page : 0
  const start = current * popularPerPage
  const waiting = location.pending || (location.status === 'ready' && !district.error && district.data !== null && !error && !data)
  return <section className={`${styles.popular} ${list.list}`} id="home-popular" aria-labelledby="popular-title" aria-busy={waiting}>
    <div className={styles.popularTitle}>
      <h2 id="popular-title">
        <svg aria-hidden="true" viewBox="0 0 24 24"><path d="m3 17 7-7 4 4 7-8m-7 0h7v7" /></svg>
        {copy.popular}
      </h2>
      {district.data ? <DistrictBadge {...district.data} />
        : waiting && <span className={styles.areaPlaceholder} aria-hidden="true" />}
    </div>
    <div className={styles.tabs} role="group" aria-labelledby="popular-title">
      {popularMetrics.map(key => <button type="button" aria-pressed={metric === key} key={key}
        onClick={() => { select(key); setPage(0) }}>{copy[key]}</button>)}
    </div>
    {!location.coordinates && !waiting ? <div className={styles.notice}>
      <span className={styles.pin}><HeaderIcon name="map" /></span>
      <p>{copy.district}</p>
      <Link prefetch={false} href={localizedPublicPath('/regions', locale)!}>{copy.regions} →</Link>
    </div> : district.error ? <Notice message={copy.noDistrict} retry={district.retry} />
      : error ? <Notice message={copy.failed} retry={retry} />
      : district.data === null ? <Notice message={copy.noDistrict} />
        : <>
          <HomeListHeader subject={copy.place} value={copy[metric]} />
          {waiting ? <ListSkeleton kind="popular" /> : rows.length ? <ol className={list.rows} start={start + 1} aria-label={copy[metric]}>
            {rows.slice(start, start + popularPerPage).map((item, index) => {
              const translations = Object.fromEntries(Object.entries(item.translations)
                .map(([code, name]) => [code, { name, roadAddress: null, jibunAddress: null }]))
              const { name } = toiletDirectoryNames({ name: item.name, translations }, locale)
              return <PlaceRow key={item.id} id={item.id} index={start + index} name={name}>
                <span className={styles.metric}>
                  {metric === 'reviews' && item.rating != null && <small>★ {item.rating.toFixed(1)}</small>}
                  <b>{item.count.toLocaleString(locale)}</b>
                </span>
              </PlaceRow>
            })}
          </ol> : <Notice message={copy.empty} />}
          <PopularPager count={rows.length} page={current} select={setPage} />
        </>}
  </section>
}

function Member({ item, preview = false }: { item: RankItem; preview?: boolean }) {
  const locale = useLocale(), copy = homeCards[locale]
  const tier = growthRankFor(item.level)
  const name = growthText(locale).ranks[growthRanks.indexOf(tier)]
  const nickname = preview ? copy.participant + ' ' + String(item.rank).padStart(2, '0')
    : item.nickname === '사용자' ? copy.member : item.nickname
  return <li className={styles.member} data-me={item.isMe} data-top={item.rank <= 3}>
    <span className={styles.order}>{item.rank}</span>
    <RankIcon rank={tier.key} size={24} decorative />
    <bdi className={styles.name} title={nickname}>{nickname}</bdi>
    {item.isMe && <em>{copy.me}</em>}
    <span className={styles.tier}>{name}</span>
    <b>Lv.{item.level}</b>
  </li>
}

function Ranking() {
  const session = useSessionProfile()
  const profile = session?.status === 'ACTIVE' && !session.consentRequired ? session : null
  const [range, select] = useState<RankRange>('1-10')
  const limitedPreview = homePreview()
  const locale = useLocale(), copy = homeCards[locale]
  // Start the public list alongside the session check. A guest never has to wait
  // for the refresh-cookie round trip. A resolved account gets its own fresh read.
  const owner = limitedPreview ? undefined : profile?.userId
  const nickname = limitedPreview ? undefined : profile?.displayName
  const requestedRange = limitedPreview ? '1-10' : range
  const publicFeed = publicRanks.get(requestedRange)!
  const feed = useMemo(() => owner ? createHomeFeed(async signal => {
    const result = await loadRanking(true, requestedRange, signal)
    signal.throwIfAborted()
    const items = result.value.items.map(({ rank, nickname, level }) => ({ rank, nickname, level, isMe: false }))
    publicFeed.prime({ items, me: null, preview: false }, result.expiresAt)
    return result
  }, true) : publicFeed, [owner, nickname, requestedRange, publicFeed])
  const snapshot = useSyncExternalStore(feed.subscribe, feed.getSnapshot, feed.getServerSnapshot)
  const fallback = useSyncExternalStore(publicFeed.watch, publicFeed.getSnapshot, publicFeed.getServerSnapshot)
  const { error } = snapshot
  const data = snapshot.data ?? (owner && !error ? fallback.data : undefined)
  const retry = feed.invalidate
  useEffect(() => {
    if (!owner) return
    const channel = rankingChanges()
    window.addEventListener(RANKING_CONSENT_CHANGED, retry)
    channel?.addEventListener('message', retry)
    return () => {
      window.removeEventListener(RANKING_CONSENT_CHANGED, retry)
      channel?.removeEventListener('message', retry)
    }
  }, [owner, retry])
  return <section id="home-ranking" className={styles.ranking} aria-labelledby="ranking-title" aria-busy={!data && !error}>
    <div className={styles.rankTitle}>
      <h2 id="ranking-title"><HeaderIcon name="achievements" />{copy.ranking}</h2>
      <HomeRankGuide />
    </div>
    <div className={styles.tabs} role="group" aria-labelledby="ranking-title">
      {rankRanges.map(key => <button key={key} type="button" aria-pressed={range === key}
        onClick={() => select(key)}>{key.replace('-', '–')}{copy.rangeSuffix}</button>)}
    </div>
    {error ? <Notice message={copy.failed} retry={retry} /> : !data ? <ListSkeleton kind="ranking" />
      : data.preview && range !== '1-10' ? <Notice message={copy.publicOnly} />
      : !data.items.length && !data.me ? <Notice message={copy.empty} />
        : <>
          {data.items.length ? <ol key={range} className={styles.members} tabIndex={0} aria-labelledby="ranking-title">
            {data.items.map(item => <Member key={item.rank} item={item} preview={data.preview} />)}
          </ol> : <Notice message={copy.empty} />}
          {data.me && <ol className={styles.own} aria-label={copy.me}><Member item={data.me} /></ol>}
        </>}
    {profile?.rankingConsentPending && <Suspense fallback={null}>
      <HomeRankingConsent key={profile.userId} viewer={profile} />
    </Suspense>}
  </section>
}

export function HomeCards() {
  const location = useHomeLocation()
  const district = useDistrict(location)
  return <div className={styles.cards}>
    <div className={styles.highlights}>
      <div className={styles.banner}><HomePromotion /></div>
      <HomeAnnouncements />
    </div>
    <HomeLocationBar location={location} area={district.error || district.data === null ? null : district.data?.area} />
    <Nearest location={location} />
    <Popular key={district.data?.code} location={location} district={district} />
    <Ranking />
  </div>
}
