import type { Locale } from '../i18n/locale'
import { openingLabels } from './detailFormatting.ts'
import { listedClockInterval, listedIrregularDayRanges } from './listedOpeningRanges.ts'

type DisplayLocale = Exclude<Locale, 'ko' | 'en'>
type Host = '영업' | '근무' | '운영' | '업무' | '개관' | '개장'

// "상시" supplies no schedule. The normalized "always" label implies daily access.
const wording = {
  ja: {
    closed: '利用不可と登録されています', regular: '通常開放', noTime: '時間帯の記載なし',
    duration: (n: number) => `${n}時間（開始・終了時刻の記載なし）`,
    host: { 영업: '営業時間', 근무: '勤務時間', 운영: '施設の運営時間', 업무: '業務時間', 개관: '開館時間', 개장: '開場時間' },
    during: '内',
  },
  'zh-CN': {
    closed: '登记为不开放', regular: '平时开放', noTime: '未注明具体时段',
    duration: (n: number) => `${n}小时（未注明起止时间）`,
    host: { 영업: '营业时间', 근무: '工作时间', 운영: '设施运营时间', 업무: '办公时间', 개관: '开馆时间', 개장: '场地开放时间' },
    during: '内',
  },
  'zh-TW': {
    closed: '登記為不開放', regular: '平時開放', noTime: '未註明具體時段',
    duration: (n: number) => `${n}小時（未註明起訖時間）`,
    host: { 영업: '營業時間', 근무: '上班時間', 운영: '設施營運時間', 업무: '辦公時間', 개관: '開館時間', 개장: '場地開放時間' },
    during: '內',
  },
  'zh-HK': {
    closed: '登記為不開放', regular: '一般開放', noTime: '未註明具體時段',
    duration: (n: number) => `${n}小時（未註明開始及結束時間）`,
    host: { 영업: '營業時間', 근무: '工作時間', 운영: '設施運作時間', 업무: '辦公時間', 개관: '開館時間', 개장: '場地開放時間' },
    during: '內',
  },
} satisfies Record<DisplayLocale, {
  closed: string
  regular: string
  noTime: string
  duration: (n: number) => string
  host: Record<Host, string>
  during: string
}>

const hostHours = /^(영업|근무|운영|업무|개관|개장)\s*(?:시간(?:\s*(내|중|동안))?|(중|시))$/u

function listedHostHours(type: string, detail: string, locale: DisplayLocale) {
  const match = hostHours.exec(detail)
  if (!match) return
  const [, kind, qualifier, shortQualifier] = match
  const labels = wording[locale]
  const hours = labels.host[kind as Host] + (qualifier || shortQualifier ? labels.during : '')
  if (type !== '불규칙') return hours

  // The facility's hours are a condition, not a confirmed opening schedule.
  if (kind === '운영' || kind === '영업' || kind === '근무') {
    return [openingLabels[locale].irregular, hours].join(' · ')
  }
}

// Use both source fields. A status must never hide a conflicting time or exception.
export function listedOpeningStatus(type: string, detail: string, locale: DisplayLocale, missingDays: string) {
  const labels = wording[locale]
  if (detail === '미개방' && (!type || type === '미개방')) return labels.closed
  if (detail === '-' && (type === '미개방' || type === '불규칙')) {
    const status = type === '미개방' ? labels.closed : openingLabels[locale].irregular
    return [status, labels.noTime].join(' · ')
  }
  if ((type === '상시' && !detail) || (!type && /^상시\s*개방$/u.test(detail))) {
    return `${labels.regular}（${labels.noTime}）`
  }
  if (type === '상시' || type === '불규칙') {
    const time = listedClockInterval(detail)
    const status = type === '상시' ? labels.regular : openingLabels[locale].irregular
    if (time) return [status, time, missingDays].join(' · ')
    if (type === '불규칙') {
      const ranges = listedIrregularDayRanges(detail, locale)
      return ranges ? [status, ranges].join(' · ') : listedHostHours(type, detail, locale)
    }
    return
  }
  if (type && type !== '정시') return

  const duration = /^(0?[1-9]|1\d|2[0-3])\s*시간$/u.exec(detail)
  if (duration) return labels.duration(Number(duration[1]))
  return listedHostHours(type, detail, locale)
}
