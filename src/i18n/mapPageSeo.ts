import type { Metadata } from 'next'
import { SITE_ORIGIN } from '../lib/robotsPolicy.ts'
import type { Locale } from './locale'
import { message } from './messages.ts'
import { homeCopy, socialMetadata } from './pageSeo.ts'
import { localizedPublicPath } from './routes.ts'

const mapTitle = '공중화장실 지도 | 내 주변 화장실 위치·개방시간·편의시설 | 급똥'
const mapDescription = '현재 위치나 검색한 장소 주변의 공중·개방 화장실을 지도에서 찾아보세요. 24시간 개방 여부나 기저귀 교환대 등 필요한 조건을 고르고, 가까운 순서와 시설별 주소, 개방시간을 확인할 수 있어요.'

export function mapMetadata(locale: Locale): Metadata {
  const title = locale === 'ko' ? mapTitle : `${message(locale, 'map.title')} | Geupddong`
  const description = locale === 'ko' ? mapDescription : homeCopy[locale].intro
  const path = localizedPublicPath('/map', locale)!
  const indexable = locale === 'ko' && process.env.SITE_INDEXABLE === 'true'
  return {
    title: { absolute: title }, description, alternates: { canonical: path },
    robots: { index: indexable, follow: indexable },
    ...socialMetadata(title, description, path, locale),
  }
}

export function mapStructuredData() {
  const url = `${SITE_ORIGIN}/map`
  const name = message('ko', 'map.title')
  const application = `${url}#web-application`
  const breadcrumb = `${url}#breadcrumb`
  return { '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: mapTitle, description: mapDescription,
      inLanguage: 'ko', isPartOf: { '@id': `${SITE_ORIGIN}/#website` },
      mainEntity: { '@id': application }, breadcrumb: { '@id': breadcrumb } },
    { '@type': 'WebApplication', '@id': application, url, name: `급똥 ${name}`, description: mapDescription,
      inLanguage: 'ko', applicationCategory: 'UtilitiesApplication', operatingSystem: 'Web' },
    { '@type': 'BreadcrumbList', '@id': breadcrumb, itemListElement: [
      { '@type': 'ListItem', position: 1, name: '급똥', item: `${SITE_ORIGIN}/` },
      { '@type': 'ListItem', position: 2, name, item: url },
    ] },
  ] }
}
