import type { ToiletDetailResponse } from '../api/toilets'
import type { Locale } from '../i18n/locale'
import { message } from '../i18n/messages'
import { localizedToiletAddress, localizeToiletDetail } from '../i18n/toiletTranslations'
import { localizedPublicPath } from '../i18n/routes'
import { regionLabel } from './toiletRoute'
import { districtForToilet, getProvince, regionName, localizedRegionPath } from './regions'
import { visibleCounts, hasValue, formatPhoneNumber, formatInstallationDate } from './detailFormatting'
import { facilitySafetyItems } from './facilitySafety'
import { detailOpeningText, koreanOpening } from './facilityVisit'

export type DetailPresentation = ReturnType<typeof detailPresentation>

// Public facility content only. No chrome, deployment ID, authentication,
// reviews, visitor location, or browser state participates in this model.
export function detailPresentation(toilet: ToiletDetailResponse, locale: Locale) {
  const t = (key: Parameters<typeof message>[1]) => message(locale, key)
  const display = localizeToiletDetail(toilet, locale)
  const district = display.longitude != null && display.latitude != null ? districtForToilet(display.id, display.longitude, display.latitude) : null
  const province = district ? getProvince(district.provinceCode) : null
  const region = district && province ? `${regionName(province, locale)} ${regionName(district, locale)}` : regionLabel(display.region)
  const groups = [
    { title: t('detail.male'), items: visibleCounts([
      { label: t('detail.toilets'), count: display.maleToiletCount },
      { label: t('detail.urinals'), count: display.maleUrinalCount },
      { label: t('detail.accessibleToilets'), count: display.maleDisabledToiletCount },
      { label: t('detail.accessibleUrinals'), count: display.maleDisabledUrinalCount },
      { label: t('detail.childToilets'), count: display.maleChildToiletCount },
      { label: t('detail.childUrinals'), count: display.maleChildUrinalCount },
    ]) },
    { title: t('detail.female'), items: visibleCounts([
      { label: t('detail.toilets'), count: display.femaleToiletCount },
      { label: t('detail.accessibleToilets'), count: display.femaleDisabledToiletCount },
      { label: t('detail.childToilets'), count: display.femaleChildToiletCount },
    ]) },
  ].filter(group => group.items.length)
  const opening = locale === 'ko' ? koreanOpening(display) : null
  return {
    title: t('detail.title'), copy: t('detail.copy'), countSuffix: locale === 'ko' ? '대' : '',
    address: { label: t('detail.address'), value: localizedToiletAddress(toilet, locale) },
    region: { label: t('detail.region'), value: region,
      href: district && province ? localizedPublicPath(localizedRegionPath(locale, district.provinceCode, district.code), locale)! : null },
    opening: { label: opening?.label ?? t('detail.openingDetails'), value: opening?.detail ?? detailOpeningText(display, locale) },
    installed: hasValue(display.installationDate) ? { label: t('detail.installed'), value: formatInstallationDate(display.installationDate, locale) } : null,
    capacity: { title: t('detail.capacity'), groups },
    safety: { title: t('detail.safety'), location: t('detail.location'), items: facilitySafetyItems(display, locale) },
    other: [
      ...(hasValue(display.agencyName) ? [{ label: t('detail.agency'), value: display.agencyName }] : []),
      ...(hasValue(display.phoneNumber) ? [{ label: t('detail.phone'), value: formatPhoneNumber(display.phoneNumber) }] : []),
      ...(hasValue(display.dataBaseDate) ? [{ label: t('detail.dataDate'), value: display.dataBaseDate }] : []),
    ],
  }
}
