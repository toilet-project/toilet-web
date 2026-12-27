import type { Locale } from './locale.ts'
import { message, type MessageKey } from './messages.ts'
import { localizedPublicPath } from './routes.ts'
import { pick, policyTitles, t, type PolicyText } from './asianPolicyData.ts'

export function accountDate(value: string, locale: Locale, dateOnly = false): string {
  // The service's zone-less timestamps are Korea time, independent of the visitor's timezone.
  const source = /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00+09:00`
    : /(?:Z|[+-]\d\d:\d\d)$/.test(value) ? value : `${value}+09:00`
  const date = new Date(source)
  if (!Number.isFinite(date.getTime())) return '—'
  const options = { timeZone: 'Asia/Seoul' }
  const language = locale === 'en' ? 'en-GB' : locale === 'ko' ? 'ko-KR' : locale
  return dateOnly ? date.toLocaleDateString(language, options)
    : date.toLocaleString(language, options)
}

const errorKeys: Readonly<Record<string, MessageKey>> = {
  '인증 시간이 만료됐어요. 다시 소셜 로그인한 뒤 계정 상태를 확인해 주세요.': 'account.sessionExpired',
  '탈퇴·복구 기능 점검 중입니다. 개인정보 문의로 요청해 주세요.': 'account.lifecycleUnavailable',
  '탈퇴 처리 결과를 확인하지 못했어요. 다시 로그인하거나 개인정보 문의로 확인해 주세요.': 'account.withdrawUnknown',
  '요청 결과를 확인하지 못했어요. 다시 소셜 로그인한 뒤 계정 상태를 확인해 주세요.': 'account.recoveryUnknown',
  '닉네임은 공백만 제외한 2~30자로 입력해 주세요. 제어 문자는 사용할 수 없어요.': 'account.nicknameInvalid',
}
/** Translate only known fixed error copy; never expose arbitrary backend text in English. */
export function accountError(reason: unknown, locale: Locale, fallback: MessageKey) {
  if (locale === 'ko' && reason instanceof Error) return reason.message
  const key = reason instanceof Error && Object.hasOwn(errorKeys, reason.message) ? errorKeys[reason.message] : fallback
  return message(locale, key)
}

const titles: Readonly<Record<string, string>> = {
  SERVICE_TERMS: 'Geupddong Terms of Service', PRIVACY_COLLECTION: 'Collection and Use of Personal Information',
  AGE_14_PLUS: 'Confirmation of Age 14 or Older', PRIVACY_POLICY: 'Privacy Policy', LOCATION_NOTICE: 'Location Information Notice',
  RANKING_PUBLICATION: 'Consent to XP ranking and public display of your nickname (optional)',
}
const asianTitles: Readonly<Record<string, PolicyText>> = {
  SERVICE_TERMS: policyTitles.terms,
  PRIVACY_COLLECTION: t('個人情報の収集・利用', '个人信息的收集与使用', '個人資料的收集與使用'),
  AGE_14_PLUS: t('14歳以上であることの確認', '确认年满14周岁', '確認年滿14歲'),
  PRIVACY_POLICY: policyTitles.privacy,
  LOCATION_NOTICE: policyTitles.location,
  RANKING_PUBLICATION: t('経験値ランキング集計とニックネーム公開への同意（任意）', '同意计算经验值排名并公开昵称（可选）', '同意計算經驗值排名並公開暱稱（選填）'),
}
export function policyTitle(locale: Locale, key: string, original: string) {
  if (locale === 'en' && Object.hasOwn(titles, key)) return titles[key]
  if (locale !== 'ko' && locale !== 'en' && Object.hasOwn(asianTitles, key)) return pick(asianTitles[key], locale)
  return original
}

/** Only the verified current document version is translated. Archives/unknown versions stay exact. */
export function policyDisplayPath(path: string, locale: Locale, version?: string): string {
  if (locale === 'ko' || version !== '1.0') return path
  if (path !== '/policies/privacy#ranking' && !/^\/policies\/(?:terms|privacy|location|all)(?:#(?:age|collection|analytics|profile-photo-overseas|erasure-records|terms|privacy|location))?$/.test(path)) return path
  return localizedPublicPath(path, locale) ?? path
}
