'use client'

import { useEffect } from 'react'
import { rememberLocale, type Locale } from '../i18n/locale'
import { getReviewTestHash } from '../lib/reviewTestToilet'

export function HomePreferences({ locale, mapPath }: { locale: Locale; mapPath: string }) {
  useEffect(() => {
    try { rememberLocale(window.localStorage, locale) } catch { /* Storage is optional. */ }
    const hash = getReviewTestHash()
    if (hash) window.location.replace(mapPath + hash)
  }, [locale, mapPath])
  return null
}
