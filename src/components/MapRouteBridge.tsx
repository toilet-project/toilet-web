'use client'

import { useLayoutEffect } from 'react'
import { MapStartup } from './MapStartup'
import { useMapRouteContext } from './mapRouteContext'
import { localizedPublicPath } from '../i18n/routes'
import type { Locale } from '../i18n/locale'
import { preloadMapResources } from '../lib/mapStartup'

// The map index needs the startup shell and route registration, without the
// detail card, public reviews or their client dependencies.
export function MapRouteBridge({ locale }: { locale: Locale }) {
  const { mounted, mapFailed, register } = useMapRouteContext()
  const path = localizedPublicPath('/map', locale)!
  useLayoutEffect(() => { register({ path, detail: null }) }, [path, register])
  if (!mounted && !mapFailed) preloadMapResources(locale)
  return mounted || mapFailed ? null : <MapStartup locale={locale} />
}
