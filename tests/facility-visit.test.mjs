import test from 'node:test'
import assert from 'node:assert/strict'
import { koreanOpening, koreanVisitFacts } from '../src/lib/facilityVisit.ts'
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
