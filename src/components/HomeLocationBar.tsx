'use client'

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocale, useMessages } from '../i18n/context'
import { homeCards } from '../i18n/homeCards'
import { HeaderIcon } from './HeaderIcon'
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
  const { status, refreshing, refreshFailed, request } = location
  const busy = refreshing || status === 'locating'
  const current = t('map.currentLocation')
  if (help && status !== 'denied') setHelp(false)
  const labels = {
    prompt: current, denied: copy.blocked, unsupported: copy.unsupported,
    locating: copy.locating, unavailable: copy.unavailable,
    ready: area === null ? copy.noDistrict : area ?? copy.locating,
  }
  const permissionAction = status === 'prompt' ? copy.allowLocation : status === 'denied' ? copy.requestAgain : null
  const label = busy ? copy.locating : permissionAction ?? copy.refreshLocation

  async function locate() {
    if (busy) return
    // A blocked browser can decline without opening its own permission prompt.
    if (await request() === 'denied') setHelp(true)
  }

  return <div className={styles.locationBar} id="home-location">
    <HeaderIcon name="map" />
    <span role="status" aria-atomic="true">
      {area && <span>{refreshFailed ? copy.lastLocation : current} </span>}
      <strong>{labels[status]}</strong>
    </span>
    {status !== 'unsupported' && <button type="button" onClick={locate} aria-disabled={busy} aria-busy={busy}
      className={permissionAction ? undefined : styles.refresh} aria-label={label} title={label}>
      {status !== 'prompt' && <svg viewBox="0 0 24 24" aria-hidden="true">
        <path d="M21 4v6h-6M3 20v-6h6M4.5 9a8 8 0 0 1 13.2-2.7L21 10M3 14l3.3 3.7A8 8 0 0 0 19.5 15" />
      </svg>}
      {permissionAction}
    </button>}
    {help && createPortal(<LocationHelp close={() => setHelp(false)} />, document.body)}
  </div>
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
