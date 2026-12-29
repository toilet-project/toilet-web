import 'server-only'
import { cache } from 'react'
import { connection } from 'next/server'
import type { Locale } from '../i18n/locale'
import { detailPresentation } from '../lib/detailPresentation'
import { createDetailFragment } from './detailFragment'
import { getToilet } from './toilets'

export const getToiletPage = cache(async (rawId: string, locale: Locale) => {
  // Only the public source is shared. Derive the HTML after visibility checks.
  await connection()
  const detail = await getToilet(rawId)
  if (!detail) return null
  return { detail, fragment: createDetailFragment(detailPresentation(detail, locale)) }
})
