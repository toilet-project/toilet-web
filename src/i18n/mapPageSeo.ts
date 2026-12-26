import type { Metadata } from 'next'
import type { Locale } from './locale'
import { message } from './messages.ts'
import { homeCopy, socialMetadata } from './pageSeo.ts'
import { localizedPublicPath } from './routes.ts'

export function mapMetadata(locale: Locale): Metadata {
  const title = `${message(locale, 'map.title')} | ${locale === 'ko' ? '급똥' : 'Geupddong'}`
  const description = homeCopy[locale].intro
  const path = localizedPublicPath('/map', locale)!
  return {
    title: { absolute: title }, description, alternates: { canonical: path },
    robots: { index: false, follow: false },
    ...socialMetadata(title, description, path, locale),
  }
}
