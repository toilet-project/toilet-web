'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { fetchToiletDetail, type ToiletDetailResponse } from '../../api/toilets'
import type { Locale } from '../../i18n/locale'
import { useMessages } from '../../i18n/context'
import { toiletTypeLabel } from '../../i18n/facilityLabels'
import { localizeToiletDetail, localizeToiletMapItem } from '../../i18n/toiletTranslations'
import { markerDetailLink } from '../../lib/regionDirectory'
import type { RegionMarkerItem } from '../../lib/regionDisplayItems'
import { formatOpenTime } from '../../lib/detailFormatting'
import { detailOpeningText } from '../../lib/facilityVisit'
import { ToiletDetailContents } from '../ToiletDetailContents'
import { ToiletShareLink } from '../ToiletShareLink'
import { OriginalSourceBadge } from '../OriginalSourceBadge'
import { SeoulLocationCredit } from '../SeoulLocationCredit'
import { PublicReviews } from '../reviews/PublicReviews'
import { koreanDetailLabel, regionText } from './regionText'

export function DistrictToiletSelection({ toilets, locale, onClose }: { toilets: RegionMarkerItem[]; locale: Locale; onClose: () => void }) {
  const t = useMessages()
  const r = regionText(locale)
  const [activeId, setActiveId] = useState<number | null>(toilets.length === 1 ? toilets[0].id : null)
  const [detail, setDetail] = useState<ToiletDetailResponse | null>(null)
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const [desktop, setDesktop] = useState(false)
  const active = toilets.find(toilet => toilet.id === activeId)
  const link = active && markerDetailLink(active)
  const display = active ? localizeToiletMapItem(active, locale) : null
  const loaded = detail?.id === activeId ? localizeToiletDetail(detail, locale) : null
  const opening = loaded ? (locale === 'en' ? formatOpenTime(loaded, locale) : detailOpeningText(loaded, locale)) : ''

  useEffect(() => {
    const media = window.matchMedia('(max-width: 640px), (max-width: 1024px) and (max-height: 500px) and (pointer: coarse)')
    const update = () => setDesktop(!media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])
  useEffect(() => {
    if (activeId == null) return
    const abort = new AbortController()
    // Only the chosen facility is fetched, never every facility in the district.
    void fetchToiletDetail(activeId, abort.signal).then(value => {
      if (!abort.signal.aborted) setDetail(value)
    }).catch(() => { if (!abort.signal.aborted) setFailed(true) })
    return () => abort.abort()
  }, [activeId, attempt])
  useEffect(() => {
    function escape(event: KeyboardEvent) { if (event.key === 'Escape') onClose() }
    document.addEventListener('keydown', escape)
    return () => document.removeEventListener('keydown', escape)
  }, [onClose])
  function choose(id: number | null) { setFailed(false); setDetail(null); setActiveId(id) }

  return <aside className={`district-map-selection${active ? ' is-facility' : ''}`} aria-label={t('detail.title')}>
    <div className="district-selection-actions">
      {active && <ToiletShareLink key={active.id} toiletId={active.id} />}
      <button type="button" className="region-selection-close" onClick={onClose} aria-label={r.closeSelection}>×</button>
    </div>
    {active && display && link ? <>
      <header className="district-selection-heading">
        {toilets.length > 1 && <button type="button" className="district-selection-back" onClick={() => choose(null)}>{t('common.back')}</button>}
        <div className="card-label-row"><span className="card-label">{toiletTypeLabel(loaded?.toiletType || display.toiletType, locale)}</span><OriginalSourceBadge toilet={loaded} locale={locale} opening={opening} /></div>
        <h2>{loaded?.name || display.name}</h2>
      </header>
      <div className="district-selection-content" aria-busy={!loaded && !failed}>
        {loaded ? <p className="district-selection-hours">{opening}</p>
          : failed ? <div className="district-selection-error" role="alert"><p>{t('detail.error')}</p><button type="button" onClick={() => { setFailed(false); setAttempt(value => value + 1) }}>{t('common.retry')}</button></div>
            : <p className="district-selection-hours is-loading" role="status">{t('detail.openingLoading')}</p>}
        {loaded && <SeoulLocationCredit locale={locale} toilet={loaded} />}
        {desktop && loaded && <>
          <PublicReviews toiletId={loaded.id} toiletName={loaded.name} toiletType={loaded.toiletType} />
          <ToiletDetailContents toilet={loaded} />
        </>}
      </div>
      <Link className="district-selection-link" href={link.href} hrefLang={link.detailLocale !== locale ? link.detailLocale : undefined}>
        {t('detail.show')}{link.detailLocale !== locale && <small className="region-link-language">{koreanDetailLabel[locale]}</small>}
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
      </Link>
    </> : <>
      <header className="district-selection-heading"><span className="card-label">{toilets.length.toLocaleString(locale)} {r.toilets}</span><h2>{localizeToiletMapItem(toilets[0], locale).displayGroupName || r.restroomList}</h2></header>
      <div className="district-selection-facilities">{toilets.map(toilet => <button key={toilet.id} type="button" onClick={() => choose(toilet.id)}><strong>{localizeToiletMapItem(toilet, locale).name}</strong><span>{t('detail.show')}</span></button>)}</div>
    </>}
  </aside>
}
