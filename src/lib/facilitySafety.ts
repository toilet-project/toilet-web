import type { ToiletDetailResponse } from '../api/toilets'
import type { Locale } from '../i18n/locale'
import { message } from '../i18n/messages.ts'
import { formatFacilityLocation, hasValue } from './detailFormatting.ts'

export type FacilitySafetyItem = ReturnType<typeof facilitySafetyItems>[number]

// Shared by full and grouped map cards. Only an explicit N confirms absence.
export function facilitySafetyItems(toilet: ToiletDetailResponse, locale: Locale) {
  const facility = (label: string, flag: string, rawLocation?: string) => {
    const available = flag === 'Y' ? true : flag === 'N' ? false : null
    return {
      label, available,
      status: message(locale, available === null ? 'metric.unknown' : available ? 'detail.available' : 'detail.unavailable'),
      statusClass: available === null ? 'is-unknown' : available ? 'is-available' : 'is-unavailable',
      location: available && hasValue(rawLocation) ? formatFacilityLocation(rawLocation, locale) : null,
    }
  }
  return [
    facility(message(locale, 'detail.bell'), toilet.hasEmergencyBell, toilet.emergencyBellLocation),
    facility('CCTV', toilet.hasCctv),
    facility(message(locale, 'detail.diaper'), toilet.hasDiaperTable, toilet.diaperTableLocation),
  ]
}
