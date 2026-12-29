'use client'

import { useSyncExternalStore } from 'react'
import { readLocalePreference, type Locale } from '../i18n/locale'
import { localizedPublicPath } from '../i18n/routes'
import { policyReturnLocale } from '../i18n/policyReturn'

/** The canonical Korean policy stays static; only its navigation uses visitor context. */
function returnLocale() {
  let preferred: Locale | null = null
  try { preferred = readLocalePreference(window.localStorage) } catch { /* Private browsing can deny storage. */ }
  return policyReturnLocale(preferred, document.referrer, window.location.origin,
    new URLSearchParams(window.location.search).get('return'))
}

const subscribe = () => () => {}
const serverLocale = (): Locale => 'ko'

export function PolicyReturnLinks() {
  const locale = useSyncExternalStore(subscribe, returnLocale, serverLocale)
  return <>
    <a href={localizedPublicPath('/', locale)!} className="policy-brand">급똥</a>
    <a href={localizedPublicPath('/map', locale)!} className="policy-home-link">지도로 돌아가기</a>
  </>
}
