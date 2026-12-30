import type { Metadata } from 'next'
import type { ToiletDetailResponse } from '../api/toilets'
import type { Locale } from './locale'
import { completeFacilityTranslation, localizedToiletAddress, localizeToiletDetail, toiletTranslation } from './toiletTranslations.ts'
import { getDisplayAddress } from '../lib/address.ts'
import { currentOpeningHours } from '../lib/detailFormatting.ts'
import { message } from './messages.ts'
import { placeData, SITE_ORIGIN, toiletMetadataText } from '../lib/seo.ts'
import { regionToiletPath } from '../lib/regionToiletPath.ts'
import { localizedPublicPath } from './routes.ts'
import { publicPageSignals } from './publicPageSeo.ts'
import { BRAND_SOCIAL_IMAGE } from '../lib/brand.ts'

import { homeCopy } from './homeCopy.ts'
export { homeCopy } from './homeCopy.ts'

const ogLocales: Record<Locale, string> = { ko: 'ko_KR', en: 'en_US', ja: 'ja_JP', 'zh-CN': 'zh_CN', 'zh-TW': 'zh_TW', 'zh-HK': 'zh_HK' }
export function socialMetadata(title: string, description: string, path: string, locale: Locale): Pick<Metadata, 'openGraph' | 'twitter'> {
  const images = [{ ...BRAND_SOCIAL_IMAGE, alt: homeCopy[locale].heading }]
  return {
    openGraph: { title, description, url: path, type: 'website', locale: ogLocales[locale], siteName: locale === 'ko' ? '급똥' : 'Geupddong', images },
    twitter: { title, description, card: 'summary_large_image', images },
  }
}

export function homeMetadata(locale: Locale): Metadata {
  const { title, description, shareDescription } = homeCopy[locale]
  const path = localizedPublicPath('/', locale)!
  return { title: { absolute: title }, description, ...publicPageSignals('/', locale), ...socialMetadata(title, shareDescription ?? description, path, locale) }
}

export function homeStructuredData(locale: Locale) {
  const { title, description } = homeCopy[locale]
  const url = new URL(localizedPublicPath('/', locale)!, SITE_ORIGIN).href
  return { '@context': 'https://schema.org', '@graph': [
    { '@type': 'WebSite', '@id': `${url}#website`, url, name: locale === 'ko' ? '급똥' : 'Geupddong', inLanguage: locale, description },
    { '@type': 'WebApplication', '@id': `${url}#web-application`, url, name: title, description, inLanguage: locale, applicationCategory: 'UtilitiesApplication', operatingSystem: 'Web' },
  ] }
}

const fitsTitle = (title: string) => [...title].length <= 65

const brand = ' | Geupddong'

function englishFacilityTitle(name: string, heading: string, address: string) {
  const full = `${heading} · ${address}${brand}`
  const lowerName = name.toLowerCase().replace(/\s+/gu, ' ')
  const included = (part: string) => lowerName.includes(part.toLowerCase())

  // Keep a complete numbered road or lot together. Only use components
  // actually present in the English address, including mountain lot numbers.
  const [first, ...areas] = address.split(/\s*,\s*/u)
  const area = areas.find(part => /^[a-z][a-z -]*-(gu|si|gun)$/i.test(part))
  if (!included(first) && (!area || !included(area)) && fitsTitle(full)) return full
  const street = /^(?:san)?\d+(?:-\d+)? [a-z0-9 -]*[a-z]$/i.test(first) && !included(first) ? first : ''
  const district = area && !included(area) ? area : ''
  const compact = heading === name ? name : `${name} — Restroom`

  // Prefer a precise street over just a district. Drop branding only when
  // needed to retain that level of detail.
  function withLocation(locations: string[]) {
    for (const ending of [brand, '']) {
      for (const location of locations) {
        const suffix = ` · ${location}${ending}`
        if (fitsTitle(heading + suffix)) return heading + suffix
        if (fitsTitle(compact + suffix)) return compact + suffix
      }
    }
  }
  const streets = district ? [`${street}, ${district}`, street] : [street]
  const located = (street && withLocation(streets)) || (district && withLocation([district]))
  // Keep the entire facility name even when the name itself exceeds the budget.
  return located || [heading + brand, compact + brand, heading].find(fitsTitle) || compact
}

type AsianLocale = Exclude<Locale, 'ko' | 'en'>
const restroomLabels = { ja: 'トイレ', 'zh-CN': '厕所', 'zh-TW': '廁所', 'zh-HK': '公廁' } as const

function fixtureLabel(detail: ToiletDetailResponse, locale: AsianLocale) {
  if (detail.hasDiaperTable === 'Y') return message(locale, 'detail.diaper')
  if (detail.maleChildToiletCount > 0 || detail.femaleChildToiletCount > 0) return message(locale, 'detail.childToilets')
  if (detail.maleDisabledToiletCount > 0 || detail.femaleDisabledToiletCount > 0) return message(locale, 'detail.accessibleToilets')
  return ''
}

function asianFacilityTitle(detail: ToiletDetailResponse, locale: AsianLocale, name: string, heading: string, address: string) {
  const label = restroomLabels[locale]
  const compact = name.includes(label) ? name : `${name}｜${label}`
  // A name ending in "路11" does not contain the address "路1".
  const start = name.indexOf(address)
  const included = start >= 0 && !/^[\d０-９-]/u.test(name.slice(start + address.length))
  const location = included ? '' : ` · ${address}`
  // A listed range alone cannot establish opening days or holiday exceptions.
  // Use at most one fact that is also shown on the detail page.
  const hours = detail.normalizedOpeningHours?.status === 'CONFIRMED' ? currentOpeningHours(detail, locale) : ''
  for (const fact of [hours, fixtureLabel(detail, locale)]) {
    if (!fact || name.includes(fact)) continue
    const title = `${compact}${location} · ${fact}`
    if (fitsTitle(title)) return fitsTitle(title + brand) ? title + brand : title
  }
  // Never truncate the address, in particular its building or lot number.
  return [heading + location + brand, compact + location + brand,
    heading + location, compact + location, heading + brand, compact + brand]
    .find(fitsTitle) ?? compact
}

export function facilityMetadataText(detail: ToiletDetailResponse, locale: Locale) {
  if (locale === 'ko') {
    const copy = toiletMetadataText(detail)
    return { title: `${copy.title} | 급똥`, description: copy.description }
  }
  const display = localizeToiletDetail(detail, locale)
  const name = display.name.trim()
  const address = localizedToiletAddress(detail, locale)
  const text = locale === 'en' ? { title: /restroom|toilet/i.test(name) ? name : `${name} — Public restroom`, description: `Find ${name}${address ? ` at ${address}` : ' in Korea'}. Check the map, opening hours and available facility information before visiting.` }
    : locale === 'ja' ? { title: `${name}｜トイレの場所・利用情報`, description: `${name}の場所、開放時間、設備の情報を確認できます。${address ? `住所：${address}。` : ''}訪問前に地図と掲載情報をご確認ください。` }
      : locale === 'zh-CN' ? { title: `${name}｜厕所位置与使用信息`, description: `查看${name}的位置、开放时间和设施信息。${address ? `地址：${address}。` : ''}出发前可通过地图确认位置和已提供的使用信息。` }
        : locale === 'zh-HK' ? { title: `${name}｜公廁位置與使用資訊`, description: `查看${name}的位置、開放時間及設施資訊。${address ? `地址：${address}。` : ''}出發前可透過地圖確認位置及已提供的使用資訊。` }
          : { title: `${name}｜廁所位置與使用資訊`, description: `查看${name}的位置、開放時間與設施資訊。${address ? `地址：${address}。` : ''}前往前可透過地圖確認位置與已提供的使用資訊。` }
  const exact = toiletTranslation(detail, locale)
  const location = getDisplayAddress(exact?.roadAddress, exact?.jibunAddress).replace(/\s+/gu, ' ')
  if (completeFacilityTranslation(exact)) {
    const title = locale === 'en' ? englishFacilityTitle(name, text.title, location)
      : asianFacilityTitle(detail, locale, name, text.title, location)
    return { title, description: text.description }
  }
  const withLocation = `${text.title} · ${location} | Geupddong`
  const title = location && !name.includes(location) && fitsTitle(withLocation)
    ? withLocation : `${text.title} | Geupddong`
  return { title, description: text.description }
}

export function localizedPlaceData(detail: ToiletDetailResponse, locale: Locale) {
  const display = localizeToiletDetail(detail, locale)
  const base = placeData(detail)
  const address = localizedToiletAddress(detail, locale)
  return { ...base, name: display.name, url: encodeURI(SITE_ORIGIN + localizedPublicPath(regionToiletPath(detail, locale), locale)!),
    description: facilityMetadataText(detail, locale).description,
    ...(address ? { address: { ...base.address, '@type': 'PostalAddress', streetAddress: address, addressCountry: 'KR' } } : {}),
  }
}
