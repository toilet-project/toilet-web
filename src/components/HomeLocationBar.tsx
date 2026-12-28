'use client'

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocale, useMessages } from '../i18n/context'
import { homeCards } from '../i18n/homeCards'
import { HeaderIcon } from './HeaderIcon'
import { PlaceSearchField } from './PlaceSearchField'
import { regionText } from './regions/regionText'
import { usePlaceSearch } from '../lib/usePlaceSearch'
import { useHomeDialog } from './useHomeDialog'
import type { useHomeLocation } from './useHomeLocation'
import styles from './HomeCards.module.css'

type Props = {
  location: ReturnType<typeof useHomeLocation>
  area: string | null | undefined
}

export function HomeLocationBar({ location, area }: Props) {
  const t = useMessages(), copy = homeCards[useLocale()]
  const [help, setHelp] = useState(false)
  const [picking, setPicking] = useState(false)
  const { status, refreshing, refreshFailed, request } = location
  const busy = refreshing || status === 'locating'
  const current = t('map.currentLocation')
  const selected = location.status === 'ready' && location.selected
  const accuracy = location.status === 'ready' ? location.accuracy : undefined
  const radius = accuracy && (accuracy >= 1000 ? Math.ceil(accuracy / 100) / 10 + 'km' : Math.ceil(accuracy) + 'm')
  const prefix = refreshFailed ? copy.lastLocation : selected ? copy.chosen : accuracy && accuracy > 100 ? copy.estimated : current
  if (help && status !== 'denied' && !selected) setHelp(false)
  const labels = {
    prompt: current, denied: copy.blocked, unsupported: copy.unsupported,
    locating: copy.locating, unavailable: copy.unavailable,
    ready: selected || (area === null ? copy.noDistrict : area ?? copy.locating),
  }
  const permissionAction = status === 'prompt' ? copy.allowLocation : status === 'denied' ? copy.requestAgain : null
  const label = busy ? copy.locating : selected ? copy.returnToDevice : permissionAction ?? copy.refreshLocation

  async function locate() {
    if (busy) return
    // A blocked browser can decline without opening its own permission prompt.
    if (await request() === 'denied') setHelp(true)
  }

  return <div className={styles.locationBar} id="home-location">
    <HeaderIcon name="map" />
    <span role="status" aria-atomic="true">
      {(area || selected) && <span>{prefix} </span>}
      <strong title={selected || undefined}>{labels[status]}</strong>
      {area && radius && <small title={copy.estimateHint}> ±{radius}</small>}
    </span>
    {status !== 'unsupported' && (!selected || !!navigator.geolocation) && <button type="button" onClick={locate} aria-disabled={busy} aria-busy={busy}
      className={permissionAction ? undefined : styles.refresh} aria-label={label} title={label}>
      {status !== 'prompt' && <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M21 4v6h-6M3 20v-6h6M4.5 9a8 8 0 0 1 13.2-2.7L21 10M3 14l3.3 3.7A8 8 0 0 0 19.5 15" />
      </svg>}
      {permissionAction}
    </button>}
    <button type="button" className={styles.setPlace} aria-haspopup="dialog" onClick={() => setPicking(true)}>
      {copy.changePlace}
    </button>
    {picking && createPortal(<PlacePicker select={location.select} close={() => setPicking(false)} />, document.body)}
    {help && (status === 'denied' || selected) && createPortal(<LocationHelp close={() => setHelp(false)} />, document.body)}
  </div>
}

function PlacePicker({ select, close }: { select: Props['location']['select']; close: () => void }) {
  const dialog = useHomeDialog()
  const locale = useLocale(), t = useMessages(), copy = homeCards[locale]
  const search = usePlaceSearch(locale, '', { includeAddresses: true })
  return <dialog ref={dialog} className={styles.picker} aria-labelledby="home-picker-title"
    aria-describedby="home-picker-hint" onCancel={close}
    onClick={event => { if (event.target === event.currentTarget) close() }}>
    <div>
      <h2 id="home-picker-title">{copy.pickTitle}</h2>
      <p id="home-picker-hint">{copy.pickHint}</p>
      <PlaceSearchField id="home-place-search" placeholder={regionText(locale).search}
        search={search} onPick={place => { select(place); close() }} />
      <button type="button" aria-label={t('common.close')} onClick={close}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M6 18 18 6" /></svg>
      </button>
    </div>
  </dialog>
}

function LocationHelp({ close }: { close: () => void }) {
  const dialog = useHomeDialog()
  const t = useMessages(), copy = homeCards[useLocale()]
  return <dialog ref={dialog} className={styles.locationHelp} aria-labelledby="location-help-title"
    aria-describedby="location-help-text" onCancel={close}
    onClick={event => { if (event.target === event.currentTarget) close() }}>
    <div>
      <h2 id="location-help-title">{copy.settings}</h2>
      <p id="location-help-text">{copy.locationHelp}</p>
      <button type="button" onClick={close}>{t('common.close')}</button>
    </div>
  </dialog>
}
