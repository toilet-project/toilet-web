import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useLocale, useMessages } from '../i18n/context'
import { mapSystemNotice } from '../i18n/mapLabels'
import { localizeToiletMapItem } from '../i18n/toiletTranslations'
import { formatDistance } from '../lib/mapListOrder'
import { MAP_LIST_PAGE_SIZE } from '../lib/mapViewport'
import { groupToiletsByCoordinate, representativeToilet, type MapPoint, type ToiletMapItem } from '../lib/toiletGrouping'
import { ToiletListItem } from './ToiletListItem'
import './map-area-rows.css'

type Props = {
  entries: { group: MapPoint; distanceInMeters: number | null }[]
  loadGroups?: (groups: MapPoint[], signal: AbortSignal) => Promise<ToiletMapItem[]>
  activeId: number | undefined
  activeGroup: { latitude: number; longitude: number } | null
  onSelect: (group: MapPoint) => void
}

function coordinate(point: Pick<MapPoint, 'latitude' | 'longitude'>) {
  return `${point.latitude}:${point.longitude}`
}

export function MapAreaRows({ entries, loadGroups, activeId, activeGroup, onSelect }: Props) {
  const locale = useLocale(), t = useMessages()
  const [limit, setLimit] = useState(MAP_LIST_PAGE_SIZE)
  const [summaries, setSummaries] = useState(() => new Map<string, ToiletMapItem[]>())
  const [failedBatch, setFailedBatch] = useState('')
  const more = useRef<HTMLButtonElement>(null)

  // The viewport owns this component's key. GPS changes only reorder its rows.
  const visible = entries.slice(0, limit)
  const missing = loadGroups ? visible.filter(({ group }) => !summaries.has(coordinate(group)))
    .slice(0, MAP_LIST_PAGE_SIZE).map(({ group }) => group) : []
  const batch = missing.map(coordinate).sort().join('|')
  const failed = Boolean(batch && failedBatch === batch)
  const canAdvance = !batch && limit < entries.length

  const requestPage = useEffectEvent(async (signal: AbortSignal) => {
    if (!loadGroups || signal.aborted) return
    try {
      const items = await loadGroups(missing, signal)
      if (signal.aborted) return
      // Record an empty response too. A facility may have moved or disappeared.
      const page = new Map<string, ToiletMapItem[]>(missing.map(group => [coordinate(group), []]))
      for (const item of items) page.get(coordinate(item))?.push(item)
      setSummaries(previous => new Map([...previous, ...page]))
    } catch {
      if (!signal.aborted) setFailedBatch(batch)
    }
  })
  useEffect(() => {
    if (!batch || failed) return
    const controller = new AbortController()
    // Skip an effect that was cleaned up immediately, including Strict Mode's initial replay.
    queueMicrotask(() => void requestPage(controller.signal))
    return () => controller.abort()
  }, [batch, failed])

  useEffect(() => {
    const button = more.current
    if (!canAdvance || !button || typeof IntersectionObserver === 'undefined') return
    const root = button.closest('.desktop-area-list-content, .mobile-area-list-content')
    let active = true
    const observer = new IntersectionObserver(records => {
      if (!active || !records.some(record => record.isIntersecting)) return
      active = false
      observer.disconnect()
      setLimit(limit + MAP_LIST_PAGE_SIZE)
    }, { root, rootMargin: '0px 0px 160px 0px' })
    observer.observe(button)
    return () => { active = false; observer.disconnect() }
  }, [canAdvance, limit])

  const groups = useMemo(() => {
    const items = [...summaries.values()].flat().map(item => localizeToiletMapItem(item, locale))
    return new Map(groupToiletsByCoordinate(items, locale).map(group => [coordinate(group), group]))
  }, [summaries, locale])

  return <>
    {visible.map(({ group: point, distanceInMeters }) => {
      const key = coordinate(point)
      const group = loadGroups ? groups.get(key) : point
      if (!group) return null
      const representative = representativeToilet(group)
      return <ToiletListItem key={key} id={representative.id} name={group.displayGroupName || representative.name} reviewPolicy="batch-only"
        type={representative.toiletType} count={group.count} distance={distanceInMeters === null ? '—' : formatDistance(distanceInMeters)}
        active={activeId === representative.id || activeGroup?.latitude === group.latitude && activeGroup.longitude === group.longitude}
        onSelect={() => onSelect(group)} />
    })}
    {failed ? <div className="map-area-page-status" role="alert">
      {mapSystemNotice('화장실 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.', locale)}
      <button className="map-area-more" type="button" onClick={() => setFailedBatch('')}>{t('common.retry')}</button>
    </div> : batch ? <p className="map-area-page-status" role="status">{t('common.loading')}</p>
      : canAdvance ? <button className="map-area-more" type="button" ref={more}
        onClick={() => setLimit(limit + MAP_LIST_PAGE_SIZE)}>{t('common.more')}</button>
      : loadGroups && entries.length > 0 && !groups.size && <p className="map-area-page-status" role="status">{t('map.empty')}</p>}
  </>
}
