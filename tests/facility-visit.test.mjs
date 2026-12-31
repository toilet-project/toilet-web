import test from 'node:test'
import assert from 'node:assert/strict'
import { detailOpeningText, koreanOpening, koreanVisitFacts } from '../src/lib/facilityVisit.ts'
import { currentOpeningHours, formatOpenTime, openingLabels } from '../src/lib/detailFormatting.ts'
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

const asianLocales = ['ja', 'zh-CN', 'zh-TW', 'zh-HK']
const paired = '(평일)09:00-18:00+(주말)10:00-16:30'
const rangeStatuses = {
  ja: ['通常開放', '不定期'],
  'zh-CN': ['平时开放', '开放时间不固定'],
  'zh-TW': ['平時開放', '開放時間不固定'],
  'zh-HK': ['一般開放', '開放時間不固定'],
}
const missingTime = {
  ja: '時間帯の記載なし', 'zh-CN': '未注明具体时段', 'zh-TW': '未註明具體時段', 'zh-HK': '未註明具體時段',
}

const hostExamples = {
  ja: ['施設の運営時間', '営業時間', '勤務時間', '内'],
  'zh-CN': ['设施运营时间', '营业时间', '工作时间', '内'],
  'zh-TW': ['設施營運時間', '營業時間', '上班時間', '內'],
  'zh-HK': ['設施運作時間', '營業時間', '工作時間', '內'],
}

const conditionalExamples = [
  [['행사시'], 'イベント開催時', '举办活动时', '舉辦活動時', '舉辦活動時'],
  [['행사기간 중'], 'イベント開催期間中', '活动期间', '活動期間', '活動期間'],
  [['행사시 개방', '행사 시 개방'], 'イベント開催時に開放', '举办活动时开放', '舉辦活動時開放', '舉辦活動時開放'],
  [['행사시에만 개방'], 'イベント開催時のみ開放', '仅在举办活动时开放', '僅在舉辦活動時開放', '僅在舉辦活動時開放'],
  [['하절기'], '夏季', '夏季', '夏季', '夏季'],
  [['하절기만 개방'], '夏季のみ開放', '仅在夏季开放', '僅在夏季開放', '僅在夏季開放'],
  [['필요시'], '必要時', '必要时', '必要時', '有需要時'],
  [['필요시 개방'], '必要に応じて開放', '必要时开放', '必要時開放', '有需要時開放'],
]

const statusExamples = {
  ja: ['利用不可と登録されています', '通常開放（時間帯の記載なし）', '営業時間内', '開館時間', '12時間（開始・終了時刻の記載なし）'],
  'zh-CN': ['登记为不开放', '平时开放（未注明具体时段）', '营业时间内', '开馆时间', '12小时（未注明起止时间）'],
  'zh-TW': ['登記為不開放', '平時開放（未註明具體時段）', '營業時間內', '開館時間', '12小時（未註明起訖時間）'],
  'zh-HK': ['登記為不開放', '一般開放（未註明具體時段）', '營業時間內', '開館時間', '12小時（未註明開始及結束時間）'],
}

for (const locale of asianLocales) {
  test(`${locale} keeps irregular conditions, opening statements and exclusivity distinct`, () => {
    const base = { ...raw, openTime: '불규칙', normalizedOpeningHours: pending }
    for (const [forms, ...translations] of conditionalExamples) {
      const expected = [listed[locale][0], rangeStatuses[locale][1], translations[asianLocales.indexOf(locale)]].join(' · ')
      for (const openTimeDetail of forms) {
        const item = { ...base, openTimeDetail }
        const original = '불규칙 · ' + openTimeDetail
        assert.equal(detailOpeningText(item, locale), expected, openTimeDetail)
        assert.equal(detailOpeningText({ ...item, openTime: ' 불규칙 ', openTimeDetail: ' ' + openTimeDetail + ' ' }, locale), expected)
        assert.equal(detailOpeningText(item, 'ko'), original)
        assert.equal(detailOpeningText(item, 'en'), 'Opening hours under review')
        assert.equal(formatOpenTime(item, locale), original)
        assert.equal(currentOpeningHours(item, locale), '')
        assert.deepEqual(facilityMetadataText(item, locale), facilityMetadataText(base, locale))
        assert.deepEqual(localizedPlaceData(item, locale), localizedPlaceData(base, locale))
      }
    }
  })

  test(`${locale} keeps irregular access and the exact facility-hours condition together`, () => {
    const [operation, business, work, during] = hostExamples[locale]
    const [, irregular] = rangeStatuses[locale]
    const base = { ...raw, openTime: '불규칙', normalizedOpeningHours: pending }
    for (const [openTimeDetail, expected] of [
      ['운영시간', operation], ['운영 시간 내', operation + during], ['운영 시', operation + during],
      ['영업시간 내', business + during], ['영업시', business + during], ['근무시간', work],
      ['영업 시간', business], ['근무 중', work + during], ['근무시간 동안', work + during],
      ['운영시간 중', operation + during],
    ]) {
      const item = { ...base, openTimeDetail }
      const original = '불규칙 · ' + openTimeDetail
      assert.equal(detailOpeningText(item, locale), [listed[locale][0], irregular, expected].join(' · '))
      assert.equal(currentOpeningHours(item, locale), '')
      assert.equal(formatOpenTime(item, locale), original)
      assert.equal(koreanOpening(item).text, original)
      assert.equal(detailOpeningText(item, 'ko'), original)
      assert.equal(detailOpeningText(item, 'en'), 'Opening hours under review')
      assert.deepEqual(facilityMetadataText(item, locale), facilityMetadataText(base, locale))
      assert.deepEqual(localizedPlaceData(item, locale), localizedPlaceData(base, locale))
    }
  })

  test(`${locale} distinguishes a listed status, host hours and a duration from a schedule`, () => {
    const [closed, regular, business, museum, duration] = statusExamples[locale]
    for (const [openTime, openTimeDetail, expected] of [
      ['미개방', '미개방', closed], [null, '미개방', closed], ['상시', null, regular],
      ['', ' 상시 개방 ', regular], ['정시', '영업시간 내', business], [null, '개관 시간', museum],
      ['정시', '12시간', duration], [null, '12 시간', duration],
      ['정시', '1시간', duration.replace('12', '1')], ['정시', '23시간', duration.replace('12', '23')],
    ]) {
      const item = { ...raw, openTime, openTimeDetail, normalizedOpeningHours: pending }
      assert.equal(detailOpeningText(item, locale), listed[locale][0] + ' · ' + expected)
      assert.equal(currentOpeningHours(item, locale), '')
      assert.equal(formatOpenTime(item, locale), [openTime, openTimeDetail].filter(Boolean).join(' · '))
      assert.equal(detailOpeningText(item, 'ko'), formatOpenTime(item, 'ko'))
      assert.equal(detailOpeningText(item, 'en'), 'Opening hours under review')
      assert.deepEqual(facilityMetadataText(item, locale), facilityMetadataText(raw, locale))
      assert.deepEqual(localizedPlaceData(item, locale), localizedPlaceData(raw, locale))
    }
  })
}

test('listed status and abbreviated hours never hide conflicting fields, extra clauses or protected hours', () => {
  const fallback = t => {
    for (const locale of asianLocales) assert.equal(detailOpeningText(t, locale), formatOpenTime(t, locale), t.openTimeDetail)
  }
  const conditional = { ...raw, openTime: '불규칙', openTimeDetail: '행사시 개방', normalizedOpeningHours: pending }
  for (const openTime of [undefined, null, '', '정시', '미개방', '상시', '불규칙 개방']) {
    fallback({ ...conditional, openTime })
  }
  for (const openTimeDetail of [null, undefined, '', '행사 시', '행사시  개방', '행사시 미개방', '행사 시에만 개방',
    '행사기간 중 (주말 제외)', '하절기 09:00~18:00', '동절기', '필요 시 개방', '필요시 개방\n휴일 미개방']) {
    fallback({ ...conditional, openTimeDetail })
  }
  for (const normalizedOpeningHours of [null, undefined]) fallback({ ...conditional, normalizedOpeningHours })
  for (const [openTime, openTimeDetail] of [
    ['상시', '-'], ['정시', '-'], [null, '-'], ['미개방', '평일 9:00~18:00'], ['미개방', paired],
    ['상시', '평일 9:00~18:00'], ['상시', paired],
    ['정시', '미개방'], ['미개방', '상시'], ['미개방', '영업시간 내'], ['미개방', '09:00~18:00'],
    ['미개방', '근무시간 내'], ['상시', '근무시간'], ['상시', '영업시간 내'], ['상시', '운영 시'],
    ['불규칙', '업무시간'], ['불규칙', '개관시간'], ['불규칙', '개장시간 내'],
    ['상시 개방', '09:00~18:00'], ['영업시간 내', '09:00~18:00'], ['정시', '상시 개방'],
    [null, '09~18'], ['', '9-18'], ['09~18시', null], ['미개방', '09~18시'], ['상시', '09~18'], ['불규칙', '9-18시'],
    ...['0~18', '00~18시', '09~24시', '9-25', '18~9시', '9~09', '9.5~18', '09~18시간',
      '평일 09~18시', '09~18(주말)', '09~18시 (공휴일 제외)', '9~12, 13~18시', '(평일)9~18시+(주말)10~16시',
      '24시간', '0시간', '1.5시간', '12시간 운영', '영업시간 (공휴일 제외)', '영업시간 외',
      '근무시간 내 휴일 미개방', '개관시간 + 2시간', '주말 12시간'].map(detail => ['정시', detail]),
  ]) fallback({ ...raw, openTime, openTimeDetail, normalizedOpeningHours: pending })
  for (const openTime of ['미개방', '불규칙']) {
    for (const openTimeDetail of ['--', '–', '−', '- 휴무', '주말 미개방', '- 9:00~18:00']) {
      fallback({ ...raw, openTime, openTimeDetail, normalizedOpeningHours: pending })
    }
  }
  for (const openTime of ['상시', '불규칙']) {
    for (const openTimeDetail of [
      '0:00~18:00', '00:00~24:00', '09:00~24:01', '24:00~24:00', '9:60~18:00', '9:00~18:60',
      '9:00~09:00', '22:00~02:00', '9:0~18:00', '09:00~18:0', '009:00~18:00', '9: 00~18:00',
      '09:00/18:00', '9시~18시', '9:00~18시', '9:00~18:00 영업시간 내',
      '(9:00~18:00)', '9:00~18:00(주말)', '9:00~18:00 (공휴일 제외)',
      '9:00~12:00, 13:00~18:00', '미개방', '12시간', '주말 휴무',
      '평일 00:00~17:00', '평일 9:00~24:00', '평일 12:01~12:01', '평일 22:00~02:00',
      '평일 9:60~17:00', '평일 9시~18시', '평일 09~18시', '평일 09:00~17:00 (공휴일 제외)',
      '주말 10:00~16:00', '매일 9:00~18:00', '월~금 9:00~18:00', '09:00~18:00(평일)',
      '주말 10:00~16:00, 평일 9:00~18:00', '평일 9:00~18:00; 평일 10:00~12:00',
      '평일 9:00~18:00, 주말 10:00~24:00', '평일 9:00~18:00, 주말 00:00~06:00',
      '평일 9:00~18:00, 주말 10:00~16:60', paired + ' 일요일 제외', paired + '+휴일 10:00~14:00',
      '운영시간 외', '영업시간 내 (공휴일 제외)', '근무시간 중 미개방', '영업시간 9~18시', '운영시간 + 근무시간',
      '평일 운영시간', '영업시간에만', '근무시간에 따름', '운영시간 내 휴무', '운영시간\n주말 제외',
    ]) fallback({ ...raw, openTime, openTimeDetail, normalizedOpeningHours: pending })
  }
  for (const patch of [
    { manualOverride: true }, { manualOverride: undefined }, { sourceChanged: true }, { sourceChanged: undefined },
    { status: 'CONFIRMED' }, { status: 'PARSED' }, { status: undefined }, { holidayPolicy: undefined }, { openingPolicy: undefined },
    { schedules: [{}] }, { schedules: undefined }, { schedules: null }, { schedules: '' }, { schedules: { length: 0 } },
    { holidayPolicy: 'CLOSED' }, { openingPolicy: 'IRREGULAR' }, { open24h: true }, { open24h: false }, { open24h: undefined },
  ]) {
    const normalizedOpeningHours = { ...pending, ...patch }
    fallback({ ...conditional, normalizedOpeningHours })
    for (const openTimeDetail of ['12시간', '09~18', '09~18시']) {
      fallback({ ...raw, openTimeDetail, normalizedOpeningHours })
    }
    for (const openTime of ['상시', '불규칙']) fallback({ ...raw, openTime, normalizedOpeningHours })
    for (const openTimeDetail of ['영업시간 내', '-', '평일 9:00~18:00', paired]) {
      fallback({ ...raw, openTime: '불규칙', openTimeDetail, normalizedOpeningHours })
    }
    fallback({ ...raw, openTime: '미개방', openTimeDetail: '-', normalizedOpeningHours })
  }
})

for (const locale of asianLocales) {
  test(`${locale} formats listed statuses, abbreviated hours, end-of-day and ordered day ranges only in the detail display`, () => {
    const [label, missing, weekdays, weekends] = listed[locale]
    const [regular, irregular] = rangeStatuses[locale]
    const [closed] = statusExamples[locale]
    const { days } = openingLabels[locale]
    const base = { ...raw, normalizedOpeningHours: pending,
      translations: { [locale.toLowerCase()]: { name: 'Test', roadAddress: 'Test 1' } } }
    for (const [source, expected, openTime = '정시'] of [
      ['-', closed + ' · ' + missingTime[locale], '미개방'],
      ['-', irregular + ' · ' + missingTime[locale], '불규칙'],
      ['평일 9:00~18:00', `${irregular} · ${weekdays} 09:00–18:00`, '불규칙'],
      ['(평일): 0:01～23:59', `${irregular} · ${weekdays} 00:01–23:59`, '불규칙'],
      [paired, `${irregular} · ${weekdays} 09:00–18:00 · ${weekends} 10:00–16:30`, '불규칙'],
      ...[',', ';', '/', '·'].map(separator => [`평일 9:05~17:50 ${separator} 주말 10:10~15:15`,
        `${irregular} · ${weekdays} 09:05–17:50 · ${weekends} 10:10–15:15`, '불규칙']),
      ['9:00 ~ 18:30', `${regular} · 09:00–18:30 · ${missing}`, '상시'],
      ['9:00 ~ 18:30', `${irregular} · 09:00–18:30 · ${missing}`, '불규칙'],
      ['0:01～9:05', `${regular} · 00:01–09:05 · ${missing}`, '상시'],
      ['23:59〜24:00', `${irregular} · 23:59–24:00 · ${missing}`, '불규칙'],
      ...['∼', '–', '—', '-'].map(separator => [`08:30${separator}24:00`, `${regular} · 08:30–24:00 · ${missing}`, '상시']),
      ['09~18', `09:00–18:00 · ${missing}`],
      ['09~18시', `09:00–18:00 · ${missing}`],
      ['9-18시', `09:00–18:00 · ${missing}`, null],
      ['1 ～ 23', `01:00–23:00 · ${missing}`],
      ['7 – 9시', `07:00–09:00 · ${missing}`, ''],
      ['9:00~24:00', `09:00–24:00 · ${missing}`],
      ['9시∼18시', `09:00–18:00 · ${missing}`],
      ['9시 30분~18시 05분', `09:30–18:05 · ${missing}`],
      ['정시(9:00~17:30)', `09:00–17:30 · ${missing}`],
      ['평일정시(09:00∼18:00)', `${weekdays} 09:00–18:00`],
      ['09:00~18:00(평일)', `${weekdays} 09:00–18:00`],
      ['(월~금)09:00~18:00', `${days[0]}–${days[4]} 09:00–18:00`],
      [paired, `${weekdays} 09:00–18:00 · ${weekends} 10:00–16:30`],
      ['(주말)10:00~16:30+(평일)09:00~18:00', `${weekends} 10:00–16:30 · ${weekdays} 09:00–18:00`],
    ]) {
      const item = { ...base, openTime, openTimeDetail: source }
      const original = [openTime, source].filter(Boolean).join(' · ')
      assert.equal(detailOpeningText(item, locale), `${label} · ${expected}`, source)
      assert.equal(detailOpeningText({ ...item, openTimeDetail: ' ' + source + ' ' }, locale), `${label} · ${expected}`)
      assert.equal(detailOpeningText(item, 'en'), 'Opening hours under review')
      assert.equal(koreanOpening(item).text, original)
      assert.equal(detailOpeningText(item, 'ko'), original)
      assert.equal(formatOpenTime(item, locale), original)
      assert.equal(currentOpeningHours(item, locale), '')
      assert.deepEqual(facilityMetadataText(item, locale), facilityMetadataText(base, locale))
      assert.deepEqual(localizedPlaceData(item, locale), localizedPlaceData(base, locale))
    }
  })
}

test('Japanese and Chinese detail keeps the whole source when any clause is invalid or protected', () => {
  const example = { ...raw, openTimeDetail: paired, normalizedOpeningHours: pending }
  const invalid = ['00:00~24:00', '0시~24시', '09시~24시', '09:00~24:01', '24:00~24:00',
    '평일정시(09:00~18:00', '주말 09:00~18:00(평일)', '09:00~24:00 (공휴일 제외)',
    '(평일)09:00-18:00+(주말)22:00-02:00', '(평일)09:00-18:00+(주말)10:00-16:60',
    '(주말)10:00-16:30+(주말)09:00-18:00', paired + '+(공휴일)10:00~15:00', paired + ' 휴일 미개방']
  for (const item of [
    ...invalid.map(openTimeDetail => ({ ...example, openTimeDetail })),
    { ...example, openTime: '상시' },
    ...[{ sourceChanged: true }, { manualOverride: true }, { holidayPolicy: 'CLOSED' }, { schedules: [{}] },
      { status: 'CONFIRMED', openingPolicy: 'ALWAYS', open24h: true }]
      .map(fields => ({ ...example, normalizedOpeningHours: { ...pending, ...fields } })),
  ]) {
    for (const locale of asianLocales) {
      assert.equal(detailOpeningText(item, locale), formatOpenTime(item, locale), item.openTimeDetail)
    }
  }
})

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
  for (const fields of [{ normalizedOpeningHours: null }, { openTime: '미개방' },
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
