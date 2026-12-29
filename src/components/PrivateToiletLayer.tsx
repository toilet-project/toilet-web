'use client'

import { useLayoutEffect, useRef, useState, type RefObject } from 'react'
import { isPrivateToiletOwnerActive, readPrivateToilets } from '../api/privateToilets'
import { useLocale, useMessages } from '../i18n/context'
import { browserSession } from '../lib/browserSession'
import { afterMarkerPaint } from '../lib/mapListWindow'
import { createMapCoordinate, createMapOverlay, type MapInstance, type MapOverlay } from '../lib/mapProvider'
import { ToiletCardHeader } from './ToiletCardHeader'
import './private-toilet-layer.css'

const privateLabel = {
  ko: '나만 보기', en: 'Only you', ja: '自分のみ', 'zh-CN': '仅自己可见', 'zh-TW': '僅自己可見', 'zh-HK': '僅自己可見',
}
type Detail = { name: string; address: string; hours: string }
type Props = {
  owner: string
  mapRef: RefObject<MapInstance | null>
  acceptClick: (event: MouseEvent) => boolean
}

// This layer never enters MapApp's URL-backed selection, public caches or
// click tracking. Its SDK overlays are disposed independently of public pins.
export function PrivateToiletLayer({ owner, mapRef, acceptClick }: Props) {
  const locale = useLocale()
  const t = useMessages()
  const [detail, setDetail] = useState<Detail | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const label = privateLabel[locale]
  useLayoutEffect(() => {
    const map = mapRef.current
    if (!map) return
    let request: AbortController | undefined
    let cancelFrame: (() => void) | undefined
    const overlays: MapOverlay[] = []

    function remove() {
      cancelFrame?.()
      request?.abort()
      request = undefined
      for (const overlay of overlays.splice(0)) overlay.setMap(null)
      dialog.current?.close()
      setDetail(null)
    }

    function sync() {
      if (document.hidden || !isPrivateToiletOwnerActive(owner)) return remove()
      if (request) return
      const controller = new AbortController()
      request = controller
      const current = () => !controller.signal.aborted && !document.hidden
        && mapRef.current === map && isPrivateToiletOwnerActive(owner)
      cancelFrame = afterMarkerPaint(() => {
        if (!current() || !map) return
        void readPrivateToilets(owner, locale, controller.signal).then(rows => {
          if (!current()) return
          for (const { latitude, longitude, ...summary } of rows) {
            const pin = document.createElement('button')
            pin.type = 'button'
            pin.className = 'toilet-marker private-toilet-marker'
            pin.setAttribute('aria-label', label + ' · ' + summary.name)
            pin.setAttribute('aria-haspopup', 'dialog')
            pin.title = label + ' · ' + summary.name
            pin.innerHTML = '<span class="toilet-marker-pin" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 0 1 8 0v3M12 14v3"/></svg></span>'
            pin.addEventListener('click', event => {
              if (current() && acceptClick(event)) setDetail(summary)
            }, { signal: controller.signal })
            const overlay = createMapOverlay(map, {
              position: createMapCoordinate(map, latitude, longitude), content: pin, yAnchor: 1, zIndex: 5, clickable: false,
            })
            overlays.push(overlay)
            overlay.setMap(map)
          }
        }).catch(() => { if (current()) remove() })
      })
    }

    const unsubscribe = browserSession.subscribe(sync)
    document.addEventListener('visibilitychange', sync)
    window.addEventListener('pagehide', remove)
    window.addEventListener('pageshow', sync)
    sync()
    return () => {
      unsubscribe()
      document.removeEventListener('visibilitychange', sync)
      window.removeEventListener('pagehide', remove)
      window.removeEventListener('pageshow', sync)
      remove()
    }
  }, [owner, mapRef, acceptClick, locale, label])

  useLayoutEffect(() => {
    const node = dialog.current
    if (detail && node && !document.hidden && isPrivateToiletOwnerActive(owner)) {
      node.showModal()
      return () => node.close()
    }
  }, [detail, owner])

  if (!detail) return null
  return <dialog ref={dialog} className="private-toilet-detail" aria-modal="true" aria-labelledby="private-toilet-title"
    onCancel={() => setDetail(null)}>
    <ToiletCardHeader closeLabel={t('common.close')} onClose={() => setDetail(null)}>
      <span className="card-label">{label}</span>
    </ToiletCardHeader>
    <h2 id="private-toilet-title">{detail.name}</h2>
    <dl>
      {detail.address && <div><dt>{t('detail.address')}</dt><dd>{detail.address}</dd></div>}
      <div><dt>{t('detail.openingDetails')}</dt><dd>{detail.hours}</dd></div>
    </dl>
  </dialog>
}
