import type { Metadata } from 'next'
import type { ToiletDetailResponse } from '../api/toilets'
import type { Locale } from '../i18n/locale'
import { facilitySeoSignals } from '../i18n/facilitySeo.ts'
import { facilityMetadataText, socialMetadata } from '../i18n/pageSeo.ts'
import { toiletTranslation } from '../i18n/toiletTranslations.ts'

// Only the reviewed district, source wording and translated building pattern
// qualify. Keep the stored name for slugs, Place, descriptions and page content.
function reviewedWingTitle(detail: ToiletDetailResponse, locale: Locale, title: string) {
  if (detail.dataSource !== 'PUBLIC_DATA' || !detail.region) return title
  const { sigunguCode, sigunguName } = detail.region
  if (sigunguCode !== '41450' && sigunguCode !== '28275') return title
  const name = toiletTranslation(detail, locale)?.name?.trim()
  if (!name || !title.startsWith(name)) return title

  if (sigunguCode === '41450' && locale === 'zh-HK' && sigunguName
    && /^\p{Script=Han}+市政府大樓3樓$/u.test(name)) {
    if (detail.name === `${sigunguName}청 본관 3층`) return title.replace('市政府大樓3樓', '市政府主樓3樓')
    if (detail.name === `${sigunguName}청 별관동 3층`) return title.replace('市政府大樓3樓', '市政府附樓3樓')
  }
  // Check the district wording against both source addresses, since it
  // differs from the administrative name in the region field.
  const district = /^([가-힣]+구)청 본관$/u.exec(detail.name)?.[1]
  if (sigunguCode === '28275' && district && detail.roadAddress?.includes(district) && detail.jibunAddress?.includes(district)) {
    if (locale === 'zh-CN' && /^\p{Script=Han}+区办公大楼$/u.test(name)) return title.replace('区办公大楼', '区办公主楼')
    if (locale === 'zh-TW' && /^\p{Script=Han}+區辦公大樓$/u.test(name)) return title.replace('區辦公大樓', '區辦公主樓')
  }
  return title
}

export function facilityMetadata(detail: ToiletDetailResponse, locale: Locale, legacyAlias = false): Metadata {
  const seo = facilitySeoSignals(detail, locale)
  const { title: originalTitle, description } = facilityMetadataText(detail, locale)
  // Retain the existing exclusion for foreign legacy aliases; the canonical
  // facility page still uses translation eligibility, including missing data.
  const alias = legacyAlias && locale !== 'ko' && !seo.canonical.endsWith(`/toilet/${detail.id}`)
  const title = seo.eligible && !alias ? reviewedWingTitle(detail, locale, originalTitle) : originalTitle
  return { title: { absolute: title }, description,
    robots: { ...seo.robots, index: seo.robots.index && !alias },
    alternates: { canonical: seo.canonical, languages: seo.languages },
    ...socialMetadata(title, description, seo.canonical, locale) }
}
