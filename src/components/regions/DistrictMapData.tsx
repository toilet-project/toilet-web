'use client'

import { Suspense, useCallback, useEffect, useState } from 'react'
import { localizedRegionPath, type Region } from '../../lib/regions'
import type { Locale } from '../../i18n/locale'
import type { RegionMarkerItem } from '../../lib/regionDisplayItems'
import { loadDistrictBoundary, loadDistrictMarkers } from '../../lib/regionNavigationClient'
import { localizedPublicPath } from '../../i18n/routes'
import { DistrictDirectory, type DistrictDirectoryData } from './DistrictDirectory'
import { DistrictNaverMap } from './DistrictNaverMap'
import { regionText } from './regionText'
import { useMessages } from '../../i18n/context'
import outlineAssets from '../../../data/regions/outline-assets.json' with { type: 'json' }

export function DistrictMapData({ district, locale, directory, onMarkerCount }: {
  district: Region; locale: Locale; directory?: DistrictDirectoryData; onMarkerCount: (code: string, count: number) => void
}) {
  const t = regionText(locale), message = useMessages()
  const [precise, setPrecise] = useState<Region | 'failed' | null>(null)
  const [markers, setMarkers] = useState<RegionMarkerItem[] | 'failed' | null>(null)
  const [mapFailed, setMapFailed] = useState(false)
  const onMapFailure = useCallback(() => setMapFailed(true), [])
  // The parent keys this component by locale and district. Keep successful
  // resources through retries, including markers when only the SDK failed.
  useEffect(() => {
    if (precise !== null) return
    let active = true
    void import('../../lib/mapProvider').then(module => module.prepareNaverMap(locale)).catch(() => {})
    void loadDistrictBoundary(district.code).then(geometry => { if (active) setPrecise({ ...district, geometry }) })
      .catch(() => { if (active) setPrecise('failed') })
    return () => { active = false }
  }, [district, locale, precise])
  useEffect(() => {
    if (markers !== null) return
    let active = true
    void loadDistrictMarkers(district.code, locale).then(data => {
      if (!active) return
      setMarkers(data)
      onMarkerCount(district.code, data.length)
    })
      .catch(() => { if (active) setMarkers('failed') })
    return () => { active = false }
  }, [district.code, locale, markers, onMarkerCount])

  const failed = mapFailed || precise === 'failed' || markers === 'failed'
  function retry() {
    if (precise === 'failed') setPrecise(null)
    if (markers === 'failed') setMarkers(null)
    setMapFailed(false)
  }
  return <>
    {failed ? <div className="district-map-wrap district-map-fallback">
      <p role="alert">{t.mapError}</p>
      <div className="district-map-actions">
        <button type="button" onClick={retry}>{message('common.retry')}</button>
        {!directory && markers === 'failed' && <a data-server-directory=""
          href={localizedPublicPath(localizedRegionPath(locale, district.provinceCode, district.code), locale)!}>{t.restroomList}</a>}
      </div>
    </div> : precise ? <DistrictNaverMap district={precise} toilets={markers ?? []} locale={locale} loading={markers === null} onFailure={onMapFailure} />
      : <div className="district-map-wrap region-district-loading" role="status" aria-label={t.loading}>
        <img src={outlineAssets[district.code as keyof typeof outlineAssets]} alt="" /><span>{t.loading}</span>
      </div>}
    <Suspense fallback={null}>
      <DistrictDirectory directory={directory} markers={markers === 'failed' ? null : markers} locale={locale}
        mapFailed={failed} />
    </Suspense>
  </>
}
