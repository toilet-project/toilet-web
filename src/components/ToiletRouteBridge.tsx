'use client'

import { MapStartup } from './MapStartup'
import { useLayoutEffect } from 'react'
import type { ToiletDetailResponse } from '../api/toilets'
import { useMapRouteContext } from './mapRouteContext'
import { ToiletDetailContents } from './ToiletDetailContents'
import { ToiletShareLink } from './ToiletShareLink'
import { InitialToiletContents } from './InitialToiletContents'
import type { DetailFragment } from '../server/detailFragment'
import { OriginalSourceBadge } from './OriginalSourceBadge'
import { ToiletCommunityRow, ToiletReportEntry } from './ToiletCommunityRow'
import { ToiletCardHeader } from './ToiletCardHeader'
import { PublicReviews } from './reviews/PublicReviews'
import { formatOpenTime } from '../lib/detailFormatting'
import { toiletPath } from '../lib/toiletRoute'
import { localizedPublicPath } from '../i18n/routes'
import type { Locale } from '../i18n/locale'
import { toiletTypeLabel } from '../i18n/facilityLabels'
import { message } from '../i18n/messages'
import { localizeToiletDetail } from '../i18n/toiletTranslations'

export function ToiletRouteBridge({ detail, locale = 'ko', path: overridePath, fragment }: { fragment?: DetailFragment; detail: ToiletDetailResponse | null; locale?: Locale; path?: string }) {
  const { mounted, mapFailed, register } = useMapRouteContext()
  const mapPath = localizedPublicPath('/map', locale)!
  const path = overridePath ?? (detail ? localizedPublicPath(toiletPath(detail.id), locale)! : mapPath)
  const t = (key: Parameters<typeof message>[1]) => message(locale, key)
  const reviewsEnabled = process.env.NEXT_PUBLIC_REVIEW_DESIGN_PREVIEW === 'true' || process.env.NEXT_PUBLIC_REVIEW_API_ENABLED === 'true'
  const displayDetail = detail ? localizeToiletDetail(detail, locale) : null
  useLayoutEffect(() => { register({ path, detail }) }, [detail, path, register])

  // Visible initial card, then the same data/component in the existing interactive map card.
  if (mounted) return null
  if (!detail || !displayDetail) return mapFailed ? null : <MapStartup locale={locale} />
  return <div className={mapFailed ? 'route-card-stage map-unavailable' : 'route-card-stage'}><aside className="place-card initial-route-card route-preview-card" aria-label={t('detail.title')}>
    {!mapFailed && <button type="button" className="mobile-card-handle" disabled aria-expanded={false}>{t('detail.show')}</button>}
    <ToiletCardHeader closeHref={mapPath} closeLabel={t('common.close')} report={!mapFailed && reviewsEnabled && <ToiletReportEntry disabled />} share={<ToiletShareLink key={displayDetail.id} toiletId={displayDetail.id} />}><span className="card-label">{toiletTypeLabel(displayDetail.toiletType, locale)}</span><OriginalSourceBadge toilet={displayDetail} locale={locale} /></ToiletCardHeader>
    <div className="place-card-summary">{reviewsEnabled ? <div className="review-card-title-row"><h1>{displayDetail.name}</h1></div> : <h1>{displayDetail.name}</h1>}</div>
    <div className="card-scroll-content">
      <p className="open-time">{formatOpenTime(displayDetail, locale)}</p>
      {!mapFailed && <>
        <div className="distance-from-current" aria-label={t('map.distanceLoading')}><span className="distance-label">{t('map.distanceFrom')}</span><strong className="distance-value">—</strong><span className="distance-caption">{t('map.straightLine')}</span></div>
        <div className="route-preview-community"><ToiletCommunityRow pendingReport pendingReview={reviewsEnabled} /></div>
        <PublicReviews toiletId={displayDetail.id} toiletName={displayDetail.name} toiletType={displayDetail.toiletType} />
      </>}
      {fragment ? <InitialToiletContents toilet={displayDetail} fragment={fragment} /> : <ToiletDetailContents toilet={displayDetail} />}
    </div>
  </aside>
    {mapFailed && <div className="map-recovery"><button type="button" className="detail-retry" onClick={() => window.location.reload()}>{t('map.retry')}</button></div>}
  </div>
}
