import type { ToiletDetailResponse } from '../api/toilets'
import type { Locale } from '../i18n/locale'
import { localizedPublicPath } from '../i18n/routes.ts'
import { toiletTranslation } from '../i18n/toiletTranslations.ts'
import { districtForToilet, getDistrict, localizedRegionPath } from './regions.ts'
import { toiletPath } from './toiletRoute.ts'
import { urlName } from './urlName.ts'

export const facilitySlug = urlName

type RoutableToilet = Pick<ToiletDetailResponse, 'id' | 'name' | 'latitude' | 'longitude' | 'translations'>

function districtPath(locale: Locale, districtCode: string | null | undefined) {
  if (!districtCode || !/^\d{5}$/.test(districtCode)) return null
  const provinceCode = districtCode.slice(0, 2)
  return getDistrict(provinceCode, districtCode) ? localizedRegionPath(locale, provinceCode, districtCode) : null
}

function facilityPath(district: string, id: number, name: string) {
  return `${district}${toiletPath(id)}-${facilitySlug(name)}`
}

/** Validate and localize the common district path once for the whole directory. */
export function districtToiletHref(locale: Locale, districtCode: string) {
  const path = districtPath(locale, districtCode)
  const district = path && localizedPublicPath(path, locale)
  return (id: number, canonicalName: string) => district
    ? facilityPath(district, id, canonicalName)
    : localizedPublicPath(toiletPath(id), locale)!
}

/** Build a canonical path from the release snapshot without repeating polygon scans. */
export function regionToiletPathForDistrict(detail: Pick<RoutableToilet, 'id' | 'name' | 'translations'>,
  locale: Locale, districtCode: string | null | undefined) {
  const district = districtPath(locale, districtCode)
  if (!district) return toiletPath(detail.id)
  // A temporary display fallback must not become a permanent redirect slug.
  const name = toiletTranslation(detail, locale)?.name?.trim() || detail.name
  return facilityPath(district, detail.id, name)
}

export function regionToiletPath(detail: RoutableToilet, locale: Locale = 'ko') {
  if (detail.latitude == null || detail.longitude == null) return toiletPath(detail.id)
  const district = districtForToilet(detail.id, detail.longitude, detail.latitude)
  return regionToiletPathForDistrict(detail, locale, district?.code)
}

export function parseRegionToiletSegment(segment: string) {
  const match = /^([1-9]\d*)-([\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*)$/u.exec(segment)
  if (!match) return null
  const id = Number(match[1])
  return Number.isSafeInteger(id) ? id : null
}
