import test from 'node:test'
import assert from 'node:assert/strict'
import { detailOpeningText, koreanOpening, koreanVisitFacts } from '../src/lib/facilityVisit.ts'
import { formatOpenTime } from '../src/lib/detailFormatting.ts'
import { facilityMetadataText, localizedPlaceData } from '../src/i18n/pageSeo.ts'

const raw = { id: 1, name: '시험관', roadAddress: '검증로 1', openTime: '정시',
  openTimeDetail: '9:00 ~ 18:30', normalizedOpeningHours: { status: 'REVIEW_REQUIRED', sourceChanged: false } }

test('Korean detail keeps the source while presenting only explicit hours and days', () => {
  assert.deepEqual(koreanOpening(raw), { text: '09:00–18:30', note: '요일 미표기', detail: '정시 · 9:00 ~ 18:30', label: '개방시간 원문' })
  for (const [source, expected] of [['(평일)9시~18시','평일 09:00–18:00'], ['주말 10:00-16:30','주말 10:00–16:30']]) {
    const item = koreanOpening({ ...raw, openTimeDetail: source })
    assert.equal(item.text, expected)
    assert.equal(item.note, '등록 시간')
    assert.ok(item.detail.includes(source))
  }
  assert.equal(koreanOpening({ openTime: '미개방', openTimeDetail: '미개방' }).text, '미개방')
  assert.equal(koreanOpening({}).text, '개방시간 정보 없음')
  assert.equal(koreanOpening({ openTime: '정시' }).text, '개방시간 정보 없음')
})

test('midnight, exceptions, invalid times and contradictions stay literal', () => {
  for (const detail of ['09:00~18:00 (공휴일 휴무)', '10:00~18:00 + 주말 09:00~12:00', '09:00~09:00',
    '23:30~02:30', '09:60~10:00', '09:00~24:00', '09~18', '하절기 08:00-20:00', '연중무휴']) {
    const result = koreanOpening({ ...raw, openTimeDetail: detail })
    assert.equal(result.text, '정시 · ' + detail)
    assert.equal(result.note, '등록 정보')
  }
  for (const type of ['미개방','불규칙','상시']) assert.equal(koreanOpening({ ...raw, openTime: type }).text, type + ' · 9:00 ~ 18:30')
})

const pending = { status: 'REVIEW_REQUIRED', openingPolicy: 'UNKNOWN', holidayPolicy: 'UNKNOWN',
  open24h: null, schedules: [], sourceChanged: false, manualOverride: false }

const listed = {
  en: ['Listed hours', 'Days not specified', 'Weekdays', 'Weekends', 'Daily'],
  ja: ['掲載の利用時間', '曜日の記載なし', '平日', '週末', '毎日'],
  'zh-CN': ['公布的开放时间', '未注明开放日', '工作日', '周末', '每天'],
  'zh-TW': ['公布的開放時間', '未註明開放日', '平日', '週末', '每天'],
  'zh-HK': ['公布的開放時間', '未註明開放日', '平日', '週末', '每日'],
}

for (const [locale, [label, missing, weekdays, weekends, daily]] of Object.entries(listed)) {
  test(`${locale} detail localizes listed ranges without assuming missing days or changing search metadata`, () => {
    for (const [source, expected] of [[' 9:00 ~ 18:30 ', '09:00–18:30 · ' + missing],
      ['(평일)9시~18시', weekdays + ' 09:00–18:00'], ['주말 10:00-16:30', weekends + ' 10:00–16:30'],
      ['매일 0:00～23:59', daily + ' 00:00–23:59']]) {
      const t = { ...raw, openTimeDetail: source, normalizedOpeningHours: pending }
      assert.equal(detailOpeningText(t, locale), label + ' · ' + expected)
      assert.equal(formatOpenTime(t, locale), locale === 'en' ? 'Opening hours under review' : '정시 · ' + source)
      assert.deepEqual(facilityMetadataText(t, locale), facilityMetadataText(raw, locale))
      assert.equal('openingHours' in localizedPlaceData(t, locale), false)
    }
  })
}

test('all detail locales preserve current schedules and leave exceptions and stale ranges to the standard formatter', () => {
  const example = { ...raw, normalizedOpeningHours: pending }
  function checkFallback(t) {
    for (const locale of Object.keys(listed)) {
      assert.equal(detailOpeningText(t, locale), locale === 'en' ? 'Opening hours under review' : formatOpenTime(t, locale))
    }
  }
  for (const fields of [{ sourceChanged: true }, { sourceChanged: undefined }, { manualOverride: true },
    { status: 'OTHER' }, { openingPolicy: 'CLOSED' }, { holidayPolicy: 'OPEN' }, { open24h: true },
    { schedules: [{}] }, { schedules: undefined }]) {
    checkFallback({ ...raw, normalizedOpeningHours: { ...pending, ...fields } })
  }
  for (const fields of [{ normalizedOpeningHours: null }, { openTime: '미개방' }, { openTime: '불규칙' },
    ...['평일 9시~18시 (공휴일 제외)', '9:60~18:00', '22시~3시', '0시~24시', '9시~9시', '9시~12시, 13시~18시', '상시']
      .map(openTimeDetail => ({ openTimeDetail }))]) {
    checkFallback({ ...example, ...fields })
  }
  for (const status of ['PARSED', 'CONFIRMED']) {
    const hours = { ...pending, status, openingPolicy: 'ALWAYS', open24h: true }
    const t = { ...raw, normalizedOpeningHours: hours }
    assert.equal(detailOpeningText(t, 'en'), 'Open 24 hours')
    for (const locale of Object.keys(listed)) assert.equal(detailOpeningText(t, locale), formatOpenTime(t, locale))
  }
  assert.equal(detailOpeningText({}, 'en'), 'Opening hours unavailable')
})

test('only current confirmed schedules enter Korean descriptions and Place', () => {
  const full = { ...raw, hasDiaperTable: 'Y', maleDisabledToiletCount: 1, femaleChildToiletCount: 1 }
  const confirmed = { status: 'CONFIRMED', sourceChanged: false, openingPolicy: 'SCHEDULED', holidayPolicy: 'CLOSED',
    schedules: [{ dayOfWeek: 1, slotIndex: 0, startTime: '22:00', endTime: '06:00', crossesMidnight: true, closed: false }] }
  for (const change of [{}, {status:'PARSED'}, {sourceChanged:true}, {sourceChanged:undefined}, {status:'REVIEW_REQUIRED'}, {schedules:null}]) {
    const t = { ...full, normalizedOpeningHours: {...confirmed,...change} }
    const desc = facilityMetadataText(t,'ko').description
    assert.equal(desc, localizedPlaceData(t,'ko').description)
    assert.ok(desc.includes('기저귀 교환대 설치'))
    assert.ok([...desc].length <= 80)
    assert.equal(desc.includes('월 22:00–다음 날 06:00 · 공휴일 휴무'), !Object.keys(change).length)
    assert.doesNotMatch(desc,/9:00|18:30|요일 미표기|등록 정보/)
    if (change.sourceChanged) assert.doesNotMatch(koreanOpening(t).text,/다음 날|공휴일/)
  }
})

test('facts never infer access, installed equipment, or combine fixture counts', () => {
  assert.deepEqual(koreanVisitFacts({ hasDiaperTable:'N', hasEmergencyBell:'', maleToiletCount:0, maleDisabledUrinalCount:2 }), [])
  assert.deepEqual(koreanVisitFacts({ maleToiletCount:2, femaleToiletCount:3 }), ['남성 대변기 2대 · 여성 대변기 3대'])
  const t = { ...raw, femaleToiletCount:3, femaleDisabledToiletCount:1, maleChildToiletCount:2 }
  assert.deepEqual(koreanVisitFacts(t), ['장애인용 대변기','어린이용 대변기','여성 대변기 3대'])
  const meta = facilityMetadataText(t,'ko')
  assert.equal(meta.description,'시험관 화장실 · 검증로 1 · 장애인용 대변기 · 어린이용 대변기 · 여성 대변기 3대')
  assert.doesNotMatch(meta.description,/영업|개방 중|휠체어|24시간|6대/)
})
