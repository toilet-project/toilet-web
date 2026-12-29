import { useEffect, useEffectEvent, useMemo, useRef, useState } from 'react'
import { useLocale, useMessages } from '../i18n/context'
import { mapSystemNotice } from '../i18n/mapLabels'
import { localizeToiletMapItem } from '../i18n/toiletTranslations'
import { formatDistance } from '../lib/mapListOrder'
import { afterMarkerPaint } from '../lib/mapListWindow'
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
  paused?: boolean
}

function coordinate(point: Pick<MapPoint, 'latitude' | 'longitude'>) {
  return `${point.latitude}:${point.longitude}`
}

function rowKey(group: MapPoint) {
  return `${coordinate(group)}:${group.toilets?.map(item => item.id).join(',') ?? group.id}`
}

export function MapAreaRows({ entries, loadGroups, activeId, activeGroup, onSelect, paused = false }: Props) {
  const locale = useLocale(), t = useMessages()
  const [limit, setLimit] = useState(MAP_LIST_PAGE_SIZE)
  const more = useRef<HTMLButtonElement>(null)

  const visible = entries.slice(0, limit)
  // A new loader belongs to a new viewport, even if the coordinates are the
  // same. Keep matching rows for display only, never as fresh page results.
  const source = loadGroups ?? entries
  const [pages, setPages] = useState(() => ({
    source, current: new Map<string, ToiletMapItem[]>(), retained: new Map<string, MapPoint>(), requested: new Set([0]), failed: '',
  }))
  const groups = useMemo(() => {
    const items = [...pages.current.values()].flat().map(item => localizeToiletMapItem(item, locale))
    return new Map(groupToiletsByCoordinate(items, locale).map(group => [coordinate(group), group]))
  }, [pages.current, locale])
  if (pages.source !== source) {
    const retained = new Map<string, MapPoint>()
    if (loadGroups) {
      const previous = Array.isArray(pages.source)
        ? pages.source.slice(0, limit).map(entry => entry.group)
        : [...pages.retained.values(), ...groups.values()]
      const keys = new Set(visible.map(entry => rowKey(entry.group)))
      for (const group of previous) {
        const key = rowKey(group)
        if (keys.has(key)) retained.set(key, group)
      }
    }
    setPages({ source, current: new Map(), retained, requested: new Set([0]), failed: '' })
  }
  // A tab can return with hundreds of rows above the scroll position. Refresh
  // the first page and any retained pages approaching the viewport, not all of them.
  const deferred = (group: MapPoint, index: number) => typeof IntersectionObserver !== 'undefined'
    && !pages.requested.has(Math.floor(index / MAP_LIST_PAGE_SIZE)) && pages.retained.has(rowKey(group))
  const requestRetainedPage = (index: number) => {
    const page = Math.floor(index / MAP_LIST_PAGE_SIZE)
    setPages(previous => previous.source !== source || previous.requested.has(page) ? previous
      : { ...previous, requested: new Set(previous.requested).add(page) })
  }
  const missing = loadGroups ? visible.filter(({ group }, index) => !pages.current.has(coordinate(group)) && !deferred(group, index))
    .slice(0, MAP_LIST_PAGE_SIZE).map(({ group }) => group) : []
  const batch = missing.map(coordinate).sort().join('|')
  const firstPage = pages.current.size === 0
  const failed = Boolean(batch && pages.failed === batch)
  const canAdvance = !paused && !batch && limit < entries.length

  const requestPage = useEffectEvent(async (signal: AbortSignal) => {
    if (paused || !loadGroups || signal.aborted) return
    try {
      const items = await loadGroups(missing, signal)
      if (signal.aborted) return
      // Record an empty response too. A facility may have moved or disappeared.
      const page = new Map<string, ToiletMapItem[]>(missing.map(group => [coordinate(group), []]))
      for (const item of items) page.get(coordinate(item))?.push(item)
      setPages(previous => {
        if (previous.source !== source) return previous
        const retained = new Map(previous.retained)
        for (const group of missing) retained.delete(rowKey(group))
        return { ...previous, current: new Map([...previous.current, ...page]), retained, failed: '' }
      })
    } catch {
      if (!signal.aborted) setPages(previous => previous.source === source ? { ...previous, failed: batch } : previous)
    }
  })
  useEffect(() => {
    if (paused || !batch || failed) return
    const controller = new AbortController()
    const start = () => void requestPage(controller.signal)
    const cancel = firstPage && typeof requestAnimationFrame === 'function'
      ? afterMarkerPaint(start) : queueMicrotask(start)
    return () => { cancel?.(); controller.abort() }
  }, [batch, failed, firstPage, loadGroups, paused])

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

  const rows = visible.map(({ group: point, distanceInMeters }, index) => {
    const key = rowKey(point)
    const fresh = loadGroups ? groups.get(coordinate(point)) : point
    const group = fresh ?? pages.retained.get(key)
    if (!group) return null
    const representative = representativeToilet(group)
    return <ToiletListItem key={key} id={representative.id} name={group.displayGroupName || representative.name}
      type={representative.toiletType} count={group.count} distance={distanceInMeters === null ? '—' : formatDistance(distanceInMeters)}
      active={activeId === representative.id || activeGroup?.latitude === group.latitude && activeGroup.longitude === group.longitude}
      onApproach={!paused && deferred(point, index) ? () => requestRetainedPage(index) : undefined}
      disabled={paused || !fresh} onSelect={() => { if (!paused && fresh) onSelect(fresh) }} />
  })
  const hasRows = rows.some(Boolean)
  return <>
    {rows}
    {failed ? <div className={`map-area-page-status${hasRows ? ' is-sticky' : ''}`} role="alert">
      {mapSystemNotice('화장실 정보를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.', locale)}
      <button className="map-area-more" type="button" disabled={paused}
        onClick={() => setPages(previous => ({ ...previous, failed: '' }))}>{t('common.retry')}</button>
    </div> : batch && !hasRows ? !paused && <p className="map-area-page-status" role="status">{t('common.loading')}</p>
      : limit < entries.length ? <button className="map-area-more" type="button" ref={more} disabled={!canAdvance}
        onClick={() => setLimit(limit + MAP_LIST_PAGE_SIZE)}>{t('common.more')}</button>
      : loadGroups && entries.length > 0 && !hasRows && <p className="map-area-page-status" role="status">{t('map.empty')}</p>}
  </>
}
