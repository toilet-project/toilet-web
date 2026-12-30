import type { ToiletDetailResponse } from '../api/toilets'
import { currentOpeningHours } from './detailFormatting.ts'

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
  return { text: (days ? days + ' ' : '') + from + '–' + to, note: days ? '등록 시간' : '요일 미표기' }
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
  const simple = !type || type === '정시' || type === hours || !hours
  const range = simple && !toilet.normalizedOpeningHours?.sourceChanged
    ? recordedRange(hours || type) : null
  return { ...(range || { text: detail, note: '등록 정보' }), label: '개방시간 원문', detail }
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
