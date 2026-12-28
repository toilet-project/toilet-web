import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useLocale, useMessages } from '../i18n/context'
import { homeCards } from '../i18n/homeCards'
import { usePlaceSearch } from '../lib/usePlaceSearch'
import { HeaderIcon } from './HeaderIcon'
import { PlaceSearchField } from './PlaceSearchField'
import { regionText } from './regions/regionText'
import { useHomeDialog } from './useHomeDialog'
import type { useHomeLocation } from './useHomeLocation'
import type { openPlaceMap, Point } from './homePlaceMap'
import styles from './HomeCards.module.css'
import ui from './HomePlacePicker.module.css'

type Props = { location: ReturnType<typeof useHomeLocation>; close: () => void }
type Draft = Point & { name: string; fromSearch: boolean }

function inRange({ latitude, longitude }: Point) {
  return latitude >= 32 && latitude <= 40 && longitude >= 124 && longitude <= 132
}

export function HomePlacePicker({ location, close }: Props) {
  const dialog = useHomeDialog()
  const locale = useLocale(), t = useMessages(), copy = homeCards[locale], labels = regionText(locale)
  const search = usePlaceSearch(locale, '', { includeAddresses: true })
  const container = useRef<HTMLDivElement>(null)
  const [initial] = useState(() => location.coordinates && inRange(location.coordinates) ? location.coordinates : null)
  const [map, setMap] = useState<Awaited<ReturnType<typeof openPlaceMap>> | null>(null)
  const [version, setVersion] = useState(0)
  const [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)

  const pickPoint = useEffectEvent((point: Point) => {
    search.setIsPlaceSearchFocused(false)
    search.handlePlaceSearchChange('')
    const next = { ...point, name: copy.mapPoint, fromSearch: false }
    setDraft(next)
    if (!inRange(point)) return
    // Only local district geometry is needed. A later tap or search supersedes this label.
    void import('../lib/regions').then(({ districtAt, regionName }) => {
      const district = districtAt(point.longitude, point.latitude)
      if (!district) return
      const name = regionName(district, locale) + ' · ' + copy.mapPoint
      setDraft(current => current === next ? { ...next, name } : current)
    }).catch(() => { /* the pin still works without a district name */ })
  })
  useEffect(() => {
    const controller = new AbortController()
    const node = container.current!
    void import('./homePlaceMap')
      .then(({ openPlaceMap }) => {
        controller.signal.throwIfAborted()
        return openPlaceMap(node, initial, locale, ui.pin, point => pickPoint(point), controller.signal)
      })
      .then(instance => { if (!controller.signal.aborted) setMap(instance) })
      .catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [initial, locale, version])

  const latitude = draft?.latitude, longitude = draft?.longitude, fromSearch = draft?.fromSearch
  useEffect(() => {
    if (!map || latitude === undefined || longitude === undefined || !inRange({ latitude, longitude })) return
    map.place({ latitude, longitude }, !!fromSearch)
  }, [map, latitude, longitude, fromSearch])

  const valid = draft !== null && inRange(draft)
  function confirm() {
    if (!valid) return
    location.select(draft)
    close()
  }
  return <dialog ref={dialog} className={styles.picker} aria-labelledby="home-picker-title"
    aria-describedby="home-picker-hint" onCancel={close}
    onClick={event => { if (event.target === event.currentTarget) close() }}>
    <div>
      <h2 id="home-picker-title">{copy.pickTitle}</h2>
      <p id="home-picker-hint">{copy.pickHint}</p>
      <PlaceSearchField id="home-place-search" placeholder={labels.search} search={search}
        onPick={({ latitude, longitude, name }) => setDraft({ latitude, longitude, name, fromSearch: true })} />
      <div className={ui.frame} role="group" aria-label={copy.map}>
        <div className={ui.canvas} ref={container} />
        {map ? <div className={ui.zoom}>
          <button type="button" aria-label={labels.zoomIn} onClick={() => map.zoom(-1)}>+</button>
          <button type="button" aria-label={labels.zoomOut} onClick={() => map.zoom(1)}>−</button>
        </div> : <div role="status" className={ui.message}>
          {failed ? <>{copy.pickMapError}
            <button type="button" onClick={() => { setFailed(false); setVersion(v => v + 1) }}>{t('common.retry')}</button>
          </> : t('common.loading')}
        </div>}
      </div>
      <div className={ui.summary} role="status">
        {draft && <><HeaderIcon name="map" />{valid ? draft.name : copy.noDistrict}</>}
      </div>
      <div className={ui.actions}>
        <button type="button" onClick={close}>{t('common.cancel')}</button>
        <button type="button" disabled={!valid} onClick={confirm}>{copy.applyPoint}</button>
      </div>
      <button type="button" aria-label={t('common.close')} onClick={close}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg>
      </button>
    </div>
  </dialog>
}
