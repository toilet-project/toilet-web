import type { ToiletDetailResponse } from '../api/toilets'
import type { Locale } from '../i18n/locale'
import { currentOpeningHours, formatOpenTime, openingLabels } from './detailFormatting.ts'
import { abbreviatedOpeningRange, listedOpeningRanges } from './listedOpeningRanges.ts'
import { listedOpeningStatus } from './listedOpeningStatus.ts'

// A display-only reading of a complete, unambiguous time range. Never use this
// to mark a place as open now, set search filters or publish verified hours.
function recordedRange(text: string) {
  const match = /^(?:(평일|주말|매일|\(평일\)|\(주말\)|\(매일\))\s*)?(\d{1,2})(?::(\d{2})|시)\s*[~～–-]\s*(\d{1,2})(?::(\d{2})|시)$/u.exec(text)
  if (!match) return null
  const [, label, fromHour, fromMinute = '00', toHour, toMinute = '00'] = match
  if (+fromHour > 23 || +toHour > 23 || +fromMinute > 59 || +toMinute > 59) return null
  const from = fromHour.padStart(2, '0') + ':' + fromMinute
  const to = toHour.padStart(2, '0') + ':' + toMinute
  if (from >= to) return null
  const days = label?.replace(/[()]/g, '')
  return { days, time: from + '–' + to }
}

function recordedText(type?: string, detail?: string) {
  if (type && detail && type !== '정시' && type !== detail) return ''
  return detail || type || ''
}

const listedHours = {
  en: { label: 'Listed hours', missingDays: 'Days not specified' },
  ja: { label: '掲載の利用時間', missingDays: '曜日の記載なし' },
  'zh-CN': { label: '公布的开放时间', missingDays: '未注明开放日' },
  'zh-TW': { label: '公布的開放時間', missingDays: '未註明開放日' },
  'zh-HK': { label: '公布的開放時間', missingDays: '未註明開放日' },
} satisfies Record<Exclude<Locale, 'ko'>, { label: string; missingDays: string }>

// Raw hours are display hints only. Leave existing parsed, confirmed,
// manually edited or conflicting schedules to the standard formatter.
export function detailOpeningText(toilet: ToiletDetailResponse, locale: Locale) {
  const hours = toilet.normalizedOpeningHours
  if (locale !== 'ko' && hours?.status === 'REVIEW_REQUIRED'
    && hours.sourceChanged === false && hours.manualOverride === false
    && hours.openingPolicy === 'UNKNOWN' && hours.holidayPolicy === 'UNKNOWN'
    && !hours.open24h && Array.isArray(hours.schedules) && hours.schedules.length === 0) {
    const type = toilet.openTime?.trim() ?? ''
    const detail = toilet.openTimeDetail?.trim() ?? ''
    const { label, missingDays } = listedHours[locale]
    if (locale !== 'en' && hours.open24h === null) {
      const status = listedOpeningStatus(type, detail, locale, missingDays)
      if (status) return label + ' · ' + status
      const abbreviated = abbreviatedOpeningRange(type, detail)
      if (abbreviated) return label + ' · ' + abbreviated + ' · ' + missingDays
    }
    const text = recordedText(type, detail)
    const range = recordedRange(text)
    if (range) {
      if (!range.days) return `${label} · ${range.time} · ${missingDays}`
      const { weekdays, weekends, daily } = openingLabels[locale]
      const day = range.days === '평일' ? weekdays : range.days === '주말' ? weekends : daily
      return `${label} · ${day} ${range.time}`
    }
    // Extend only entries that would otherwise display Korean source text.
    if (locale !== 'en' && text && (type === '정시' || /[가-힣]/u.test(text))) {
      const localized = listedOpeningRanges(text, locale, missingDays)
      if (localized) return label + ' · ' + localized
    }
  }
  return formatOpenTime(toilet, locale)
}

export function koreanOpening(toilet: ToiletDetailResponse) {
  const current = currentOpeningHours(toilet, 'ko')
  if (current) return { text: current, note: '', detail: current, label: '개방시간 상세' }

  const type = toilet.openTime?.trim()
  const hours = toilet.openTimeDetail?.trim()
  const detail = [type, hours !== type && hours].filter(Boolean).join(' · ')
  if (!detail || detail === '정시') {
    const text = '개방시간 정보 없음'
    return { text, note: '', detail: detail || text, label: detail ? '개방시간 원문' : '개방시간 상세' }
  }

  // Keep all exceptions and conflicting fields together. Never reuse stale
  // schedules, infer weekdays or guess whether an interval crosses midnight.
  const range = toilet.normalizedOpeningHours?.sourceChanged ? null : recordedRange(recordedText(type, hours))
  const text = range ? (range.days ? range.days + ' ' : '') + range.time : detail
  const note = range ? (range.days ? '등록 시간' : '요일 미표기') : '등록 정보'
  return { text, note, label: '개방시간 원문', detail }
}

// Only describe specific fixtures. No inference about wheelchair access,
// the number of rooms, or the total number of toilets across categories.
export function koreanVisitFacts(t: ToiletDetailResponse) {
  const installed = [t.hasDiaperTable === 'Y' && '기저귀 교환대', t.hasEmergencyBell === 'Y' && '비상벨']
    .filter(Boolean).join('·')
  const special = [
    (t.maleDisabledToiletCount > 0 || t.femaleDisabledToiletCount > 0) && '장애인용 대변기',
    (t.maleChildToiletCount > 0 || t.femaleChildToiletCount > 0) && '어린이용 대변기',
  ]
  const counts = [
    t.maleToiletCount > 0 && '남성 대변기 ' + t.maleToiletCount + '대',
    t.femaleToiletCount > 0 && '여성 대변기 ' + t.femaleToiletCount + '대',
  ].filter(Boolean).join(' · ')
  return [installed && installed + ' 설치', ...special, counts].filter((fact): fact is string => !!fact)
}
