import type { ToiletDetailResponse } from '../api/toilets'
import type { Locale } from '../i18n/locale'
import { message } from '../i18n/messages'
import { fallbackToiletDisplayLanguages } from '../i18n/toiletTranslations'
import { hasVisibleKoreanOriginal } from '../lib/detailFormatting'
import { detailOpeningText } from '../lib/facilityVisit'

export function OriginalSourceBadge({ toilet, locale, opening }: {
  toilet: ToiletDetailResponse | null; locale: Locale; opening?: string
}) {
  if (!toilet) return null
  const fallbacks = fallbackToiletDisplayLanguages(toilet, locale)
  const korean = locale !== 'ko' && hasVisibleKoreanOriginal(toilet, locale, opening ?? detailOpeningText(toilet, locale))
  if (!fallbacks.length && !korean) return null
  return <>
    {fallbacks.map(source => <small key={source} className="source-language-badge">{message(locale, source === 'zh-CN' ? 'detail.simplifiedFallback' : 'detail.englishFallback')}</small>)}
    {korean && <small className="source-language-badge">{message(locale, 'detail.originalKorean')}</small>}
  </>
}
