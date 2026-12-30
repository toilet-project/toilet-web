import type { Locale } from '../i18n/locale'
import { openingLabels } from './detailFormatting.ts'

type DisplayLocale = Exclude<Locale, 'ko' | 'en'>
type Day = 'weekdays' | 'weekends' | 'daily' | 'monFri' | 'sat' | 'sun'
type Range = { day?: Day; time: string }

const dayPrefix = /^(\([^)]+\)|[가-힣]+(?:\s*[~～-]\s*[가-힣]+)?)\s*:?\s*(\d.+)$/u
const daySuffix = /^(.+[\d시분])\s*(\([^)]+\)|[가-힣]+(?:\s*[~～-]\s*[가-힣]+)?)$/u
const wrapped = /^(?:(평일|주말|매일)\s*)?(?:정시)?\s*\(\s*(.+?)\s*\)$/u

function readDay(text: string): Day | undefined {
  const label = text.replace(/^\((.*)\)$/u, '$1')
  switch (label) {
    case '평일': return 'weekdays'
    case '주말': return 'weekends'
    case '매일': return 'daily'
    case '토요일': return 'sat'
    case '일요일': return 'sun'
    default:
      if (/^(월요일\s*[~～-]\s*금요일|월\s*[~～-]\s*금)$/u.test(label)) return 'monFri'
  }
}

function dayText(day: Day, locale: DisplayLocale) {
  const labels = openingLabels[locale]
  if (day === 'monFri') return labels.days[0] + '–' + labels.days[4]
  if (day === 'sat') return labels.days[5]
  if (day === 'sun') return labels.days[6]
  return labels[day]
}

const clock = /^(\d{1,2})\s*(?::\s*(\d{2})|시(?:\s*(\d{1,2})\s*분)?)$/u
const colonRange = /^\d{1,2}:[0-5]\d\s*[~～〜∼–—-]\s*\d{1,2}:[0-5]\d$/u
function timeText(value: string) {
  const match = clock.exec(value)
  if (!match) return
  const [, hour, minutes, koreanMinutes] = match
  const minute = minutes ?? koreanMinutes ?? '00'
  if (+hour > 24 || +minute > 59) return
  return hour.padStart(2, '0') + ':' + minute.padStart(2, '0')
}

function readRange(value: string, paired = false): Range | undefined {
  const wrapper = wrapped.exec(value)
  const prefix = dayPrefix.exec(value)
  const suffix = !wrapper && !prefix && !/[시분]$/u.test(value) ? daySuffix.exec(value) : null
  const label = wrapper ? wrapper[1] : prefix?.[1] ?? suffix?.[2]
  const day = label ? readDay(label) : undefined
  if (label && !day) return
  if (paired && (!prefix || (day !== 'weekdays' && day !== 'weekends'))) return

  const range = wrapper?.[2] ?? prefix?.[2] ?? suffix?.[1] ?? value
  if (wrapper && !colonRange.test(range)) return
  const parts = range.split(/[~～〜∼–—-]/u).map(part => part.trim())
  if (parts.length !== 2) return
  const from = timeText(parts[0])
  const to = timeText(parts[1])
  if (!from || !to || from >= to || to > '24:00') return
  // Midnight is an explicit closing boundary, never a claim of all-day access.
  if (to === '24:00' && (paired || from === '00:00' || !colonRange.test(range)
    || (day && day !== 'weekdays' && day !== 'weekends' && day !== 'daily'))) return
  return { day, time: from + '–' + to }
}

// A separate status only permits a complete clock interval. Preserve all
// qualifiers, all-day candidates and ambiguous midnight starts as source text.
export function listedClockInterval(detail: string) {
  if (!colonRange.test(detail)) return
  const range = readRange(detail)
  if (range && !range.time.startsWith('00:00–')) return range.time
}

function rangeParts(value: string) {
  return value.split(/[,;/·+]/u).map(part => part.trim())
}

// With an irregular status, accept only a weekday interval and an optional
// weekend interval in that order. Never infer the missing days or drop a clause.
export function listedIrregularDayRanges(detail: string, locale: DisplayLocale) {
  const parts = rangeParts(detail)
  if (parts.length > 2) return
  const ranges: string[] = []
  for (const [index, part] of parts.entries()) {
    const prefix = dayPrefix.exec(part)
    const day = index === 0 ? 'weekdays' : 'weekends'
    if (!prefix || readDay(prefix[1]) !== day) return
    const time = listedClockInterval(prefix[2])
    if (!time || time.endsWith('–24:00')) return
    ranges.push(dayText(day, locale) + ' ' + time)
  }
  return ranges.join(' · ')
}

// A trailing 시 applies to both hours. Bare numbers need the explicit fixed-hours type.
// Parse the entire detail here so a day, exception or second interval cannot be lost.
export function abbreviatedOpeningRange(type: string, detail: string) {
  if (type && type !== '정시') return
  const match = /^(\d{1,2})\s*[~～–-]\s*(\d{1,2})\s*(시?)$/u.exec(detail)
  if (!match) return
  const [, from, to, unit] = match
  if (!type && !unit) return
  if (+from < 1 || +from >= +to || +to > 23) return
  return from.padStart(2, '0') + ':00–' + to.padStart(2, '0') + ':00'
}

// Display only. A partial match could silently discard closures or exceptions.
export function listedOpeningRanges(value: string, locale: DisplayLocale, missingDays: string) {
  const parts = rangeParts(value)
  if (parts.length === 1) {
    const item = readRange(value)
    if (!item) return
    return item.day ? dayText(item.day, locale) + ' ' + item.time : item.time + ' · ' + missingDays
  }
  if (parts.length !== 2) return
  const first = readRange(parts[0], true)
  const second = readRange(parts[1], true)
  if (!first?.day || !second?.day || first.day === second.day) return
  return dayText(first.day, locale) + ' ' + first.time + ' · ' + dayText(second.day, locale) + ' ' + second.time
}
