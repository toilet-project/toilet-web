import type { Metadata } from 'next'
import { SITE_ORIGIN } from '../lib/robotsPolicy.ts'
import type { Locale } from './locale'
import { message } from './messages.ts'
import { socialMetadata } from './pageSeo.ts'
import { publicPageSignals } from './publicPageSeo.ts'
import { localizedPublicPath } from './routes.ts'

const mapCopy: Record<Locale, { title: string; description: string }> = {
  ko: {
    title: '공중화장실 지도 | 24시간 개방·기저귀 교환대 찾기 | 급똥',
    description: '위치를 공유하지 않아도 주소나 장소명으로 가까운 화장실을 찾을 수 있어요. 지도에서 24시간 개방, 기저귀 교환대 등 필요한 조건을 선택하세요.',
  },
  en: {
    title: 'Public Restroom Map of Korea | Geupddong',
    description: 'Search by address or place name on the map of Korea. Find public restrooms open 24 hours or equipped with baby changing tables.',
  },
  ja: {
    title: '韓国の公衆トイレマップ | Geupddong',
    description: '韓国の公衆トイレを住所や地名で検索。24時間利用できるトイレや、おむつ交換台のあるトイレを地図で探せます。',
  },
  'zh-CN': {
    title: '韩国公厕地图 | Geupddong',
    description: '输入地址或地点名称，在地图上查找韩国的公厕。可筛选24小时开放或设有尿布台的公厕，查看地址和开放时间。',
  },
  'zh-TW': {
    title: '韓國公廁地圖 | Geupddong',
    description: '輸入地址或地名，在地圖上尋找韓國的公廁。可篩選 24 小時開放或設有尿布台的公廁，查看地址與開放時間。',
  },
  'zh-HK': {
    title: '韓國公廁地圖 | Geupddong',
    description: '輸入地址或地點名稱，在地圖上搜尋韓國的公廁。可篩選 24 小時開放或設有尿片更換台的公廁，查看地址及開放時間。',
  },
}

export function mapMetadata(locale: Locale): Metadata {
  const { title, description } = mapCopy[locale]
  const path = localizedPublicPath('/map', locale)!
  return {
    title: { absolute: title }, description,
    ...publicPageSignals('/map', locale),
    ...socialMetadata(title, description, path, locale),
  }
}

export function mapStructuredData(locale: Locale) {
  const { title, description } = mapCopy[locale]
  const home = new URL(localizedPublicPath('/', locale)!, SITE_ORIGIN).href
  const url = new URL(localizedPublicPath('/map', locale)!, SITE_ORIGIN).href
  const name = message(locale, 'map.title')
  const brand = locale === 'ko' ? '급똥' : 'Geupddong'
  const application = `${url}#web-application`
  const breadcrumb = `${url}#breadcrumb`
  return { '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebPage', '@id': `${url}#webpage`, url, name: title, description,
      inLanguage: locale, isPartOf: { '@id': `${home}#website` },
      mainEntity: { '@id': application }, breadcrumb: { '@id': breadcrumb } },
    { '@type': 'WebApplication', '@id': application, url, name: `${brand} ${name}`, description,
      inLanguage: locale, applicationCategory: 'UtilitiesApplication', operatingSystem: 'Web' },
    { '@type': 'BreadcrumbList', '@id': breadcrumb, itemListElement: [
      { '@type': 'ListItem', position: 1, name: brand, item: home },
      { '@type': 'ListItem', position: 2, name, item: url },
    ] },
  ] }
}
