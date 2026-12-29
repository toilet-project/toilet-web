'use client'

import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useLocale, useMessages } from '../i18n/context'
import { toiletTypeLabel } from '../i18n/facilityLabels'
import { publicReviewSummaries } from '../api/publicReviewSummaries'
import type { ListReviewSummary } from '../lib/reviewApi'
import { PUBLIC_REVIEW_API_ENABLED } from '../lib/publicReviewPrefetch'

export function ToiletListItem({ id, name, type, count, distance, active, onSelect, distanceBelow = false, disabled = false, onApproach }: {
  id: number; name: string; type?: string; count: number; distance: string; active: boolean; onSelect: () => void; distanceBelow?: boolean
  disabled?: boolean
  onApproach?: () => void
}) {
  const t = useMessages(), locale = useLocale(), root = useRef<HTMLButtonElement>(null)
  const [summary, setSummary] = useState<{ id: number; value: ListReviewSummary } | null>(null)
  const requestRefresh = useEffectEvent(() => onApproach?.())
  const deferred = Boolean(onApproach)
  useEffect(() => {
    if (!root.current || typeof IntersectionObserver === 'undefined') return
    if (deferred) {
      const observer = new IntersectionObserver(([entry]) => {
        if (entry.isIntersecting) { observer.disconnect(); requestRefresh() }
      }, { root: root.current.closest('.desktop-area-list-content, .mobile-area-list-content'), rootMargin: '160px 0px' })
      observer.observe(root.current)
      return () => observer.disconnect()
    }
    if (disabled || !PUBLIC_REVIEW_API_ENABLED || count > 1 || id <= 0) return
    let active = true, timer: ReturnType<typeof setTimeout> | undefined, unsubscribe: (() => void) | undefined
    const observer = new IntersectionObserver(([entry]) => {
      if (!active) return
      clearTimeout(timer)
      unsubscribe?.()
      unsubscribe = undefined
      // Scrolling past a row must not fetch its review summary.
      if (entry.isIntersecting) timer = setTimeout(() => {
        unsubscribe = publicReviewSummaries.watch(id, (value, pending) => {
          if (!pending) setSummary(value && { id, value })
        })
      }, 180)
    })
    observer.observe(root.current)
    return () => { active = false; observer.disconnect(); clearTimeout(timer); unsubscribe?.() }
  }, [id, count, disabled, deferred])
  const review = summary?.id === id && count === 1 ? summary.value : null
  const rating = review?.averageRating ?? review?.rating
  const tone = type?.includes('개방') ? 'is-open' : type?.includes('제보') ? 'is-reported' : 'is-public'
  return <button ref={root} type="button" className={`toilet-list-item${active ? ' is-selected' : ''}`} disabled={disabled} onClick={onSelect} aria-pressed={active}>
    <span className="toilet-list-item-heading"><strong>{name || t('map.unnamed')}</strong>{!distanceBelow && <span className="toilet-list-distance" aria-label={`${t('map.distance')} ${distance}`}>{distance}</span>}</span>
    <span className="toilet-list-item-meta">
      <span className={`toilet-list-type ${tone}`}>{toiletTypeLabel(type || '공중화장실', locale)}</span>
      {count > 1 ? <span className="toilet-list-group-count">{t('map.facilities', { count })}</span> : review && <span className={`toilet-list-rating${review.count && rating != null ? ' has-rating' : ''}`} aria-label={rating != null && review.count ? t('public.summary', { rating: rating.toFixed(1), count: review.count }) : t('public.count', { count: review.count })}>
        {rating != null && review.count > 0 && <><svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8-6.2-3.2L5.8 21 7 14.2 2 9.3l6.9-1z" /></svg><b>{rating.toFixed(1)}</b></>}
        <span>{t('public.count', { count: review.count.toLocaleString(locale) })}</span>
      </span>}
    </span>
    {distanceBelow && <span className="toilet-list-distance is-below" aria-label={`${t('map.distance')} ${distance}`}>{distance}</span>}
  </button>
}
