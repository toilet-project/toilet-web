import type { ToiletDetailResponse } from './toilets'
import { fetchSessionRead } from './session'
import { createApiUrl } from '../config/api'
import type { Locale } from '../i18n/locale'
import { localizeToiletDetail } from '../i18n/toiletTranslations'
import { getDisplayAddress } from '../lib/address'
import { browserSession } from '../lib/browserSession'
import { formatOpenTime } from '../lib/detailFormatting'
import { isKoreanMapLocation } from '../lib/mapStart'
import { toiletCoordinates } from '../lib/toiletRoute'

export function isPrivateToiletOwnerActive(owner: string) {
  const profile = browserSession.profile()
  return !!owner && profile?.userId === owner && profile.status === 'ACTIVE' && !profile.consentRequired
}

// No public facility ID, route, storage key or public detail fallback. The server
// selects the records from the authenticated cookie alone.
export async function readPrivateToilets(owner: string, locale: Locale, signal: AbortSignal) {
  const current = () => !signal.aborted && isPrivateToiletOwnerActive(owner)
  if (!current()) return []
  const response = await fetchSessionRead(createApiUrl('/api/v1/me/private-toilets'), signal)
  if (!response.ok || !current()) return []
  const data: ToiletDetailResponse[] = await response.json()
  if (!current() || !Array.isArray(data)) return []
  return data.flatMap(item => {
    const point = toiletCoordinates(item)
    if (!isKoreanMapLocation(point) || !item.name?.trim()) return []
    const localized = localizeToiletDetail(item, locale)
    return [{ ...point, name: localized.name, address: getDisplayAddress(localized.roadAddress, localized.jibunAddress),
      hours: formatOpenTime(localized, locale) }]
  })
}
