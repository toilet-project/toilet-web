import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { homeCopy, homeMetadata, homeStructuredData, facilityMetadataText, localizedPlaceData, socialMetadata } from '../src/i18n/pageSeo.ts'
import { SUPPORTED_LOCALES } from '../src/i18n/locale.ts'
import { allDistricts, getProvince, provinces, regionName } from '../src/lib/regions.ts'
import { regionSeoCopy } from '../src/i18n/regionSeoCopy.ts'
import snapshot from '../data/regions/toilet-district.json' with { type: 'json' }

test('every language has matching home title, description, social metadata and server schema', () => {
  for (const locale of SUPPORTED_LOCALES) {
    const metadata = homeMetadata(locale)
    assert.equal(metadata.title.absolute, homeCopy[locale].title)
    assert.equal(metadata.openGraph.title, metadata.title.absolute)
    assert.equal(metadata.twitter.description, metadata.openGraph.description)
    if (locale === 'ko') {
      assert.match(metadata.description, /거리순으로 최대 3곳/)
      assert.match(metadata.openGraph.description, /갑자기 화장실이 급할 때/)
      for (const text of [metadata.description, metadata.openGraph.description]) assert.ok([...text].length <= 80)
    } else assert.equal(metadata.openGraph.description, metadata.description)
    assert.ok(homeCopy[locale].heading && homeCopy[locale].intro && homeCopy[locale].regions)
    const data = homeStructuredData(locale)['@graph']
    assert.equal(data[0].description, metadata.description)
    assert.equal(data[0].inLanguage, locale)
    assert.equal(new URL(data[0].url).pathname, metadata.alternates.canonical)
  }
})

test('every province and district has distinct localized search copy within its language', () => {
  for (const locale of SUPPORTED_LOCALES) {
    const copies = [{}, ...provinces.map(p => ({ province: regionName(p, locale) })),
      ...allDistricts().map(d => ({ province: regionName(getProvince(d.provinceCode), locale), district: regionName(d, locale) }))].map(names => regionSeoCopy(locale, names))
    assert.equal(copies.length, 273)
    assert.equal(new Set(copies.map(copy => copy.title)).size, copies.length)
    if (locale === 'ko') {
      assert.equal(new Set(copies.map(copy => copy.description)).size, copies.length)
      assert.ok(copies.every(copy => [...copy.description].length <= 80))
    }
    for (const copy of copies) assert.ok(copy.description.trim())
  }
})

test('the complete Korean name snapshot yields descriptive metadata without mutating source names', () => {
  let checked = 0
  for (const [id, [, name]] of Object.entries(snapshot)) {
    const source = { id: Number(id), name, region: null, roadAddress: '', jibunAddress: '', latitude: null, longitude: null }
    const before = structuredClone(source)
    const result = facilityMetadataText(source, 'ko')
    assert.match(result.title, /화\s*장\s*실/u, id)
    assert.match(result.description, /화\s*장\s*실/u, id)
    assert.ok([...result.description].length <= 80)
    assert.doesNotMatch(result.description, /undefined|null/, id)
    assert.deepEqual(source, before)
    checked++
  }
  assert.ok(checked > 50_000)
})

test('facility snippets keep verified facts, omit stale hours and never truncate addresses mid-word', () => {
  const source = { name: '시민회관', region: { sidoName: '모의시', sigunguName: '가구' }, roadAddress: '긴길'.repeat(50),
    hasDiaperTable: 'Y', openTime: '24시간', normalizedOpeningHours: { status: 'CONFIRMED', sourceChanged: false,
      open24h: true, openingPolicy: 'ALWAYS', holidayPolicy: 'CLOSED', schedules: [] } }
  const copy = facilityMetadataText(source, 'ko')
  assert.match(copy.title, /개방시간/)
  assert.match(copy.description, /모의시 가구 · 24시간 운영 · 공휴일 휴무 · 기저귀 교환대 설치/)
  assert.doesNotMatch(copy.description, /긴길/)
  for (const fields of [{ sourceChanged: true }, { status: 'REVIEW_REQUIRED' }, { status: 'PARSED' }]) {
    const uncertain = facilityMetadataText({ ...source, normalizedOpeningHours: { ...source.normalizedOpeningHours, ...fields } }, 'ko')
    assert.doesNotMatch(uncertain.description, /24시간|공휴일/)
  }
  const long = facilityMetadataText({ ...source, name: '🏢'.repeat(80) }, 'ko')
  assert.ok([...long.description].length <= 80)
  assert.doesNotMatch(long.description, /\uFFFD/)
})

test('same-name facilities use complete addresses in their own language, without IDs or fallback translations', () => {
  for (const locale of SUPPORTED_LOCALES) {
    const title = n => facilityMetadataText({
      name: '검증관', roadAddress: `검증로 ${n}`,
      translations: { [locale]: { name: 'Example', roadAddress: `Test Rd ${n}` } },
    }, locale).title
    assert.notEqual(title(11), title(12))
    assert.ok(title(11).includes(locale === 'ko' ? '검증로 11' : 'Test Rd 11'))
  }
  const noTranslation = { name: '검증관', roadAddress: '검증로 11', translations: { en: { name: 'Example', roadAddress: 'Test Rd 11' } } }
  assert.doesNotMatch(facilityMetadataText(noTranslation, 'zh-TW').title, /검증로|Test Rd/u)
})

test('English titles keep same-name facilities distinct within a district and across districts', () => {
  const english = (number, district) => {
    const roadAddress = `${number} Lake-ro, ${district}, Example City, Example Province`
    const detail = { name: '모의 공원', translations: { en: { name: 'Sample Park', roadAddress } } }
    const copy = facilityMetadataText(detail, 'en')
    assert.ok(copy.description.includes(roadAddress))
    assert.ok([...copy.title].length <= 65)
    return copy.title
  }
  const first = english('17', 'Test-gu')
  assert.equal(first, 'Sample Park — Public restroom · 17 Lake-ro, Test-gu | Geupddong')
  assert.notEqual(first, english('17-2', 'Test-gu'))
  assert.notEqual(first, english('17', 'West-gu'))
})

test('English titles keep whole address components and avoid repeating names and labels', () => {
  const title = (name, roadAddress, jibunAddress) => facilityMetadataText({
    name: '모의 공원', roadAddress: '원문로 1', translations: { en: { name, roadAddress, jibunAddress } },
  }, 'en').title
  assert.equal(title('Sample Restroom', '17 Lake-ro'), 'Sample Restroom · 17 Lake-ro | Geupddong')
  assert.equal(title('Sample Park', '', 'San42-1 Sample-ri, Example-gun, Example Province'),
    'Sample Park — Public restroom · San42-1 Sample-ri | Geupddong')
  const longAddress = '17 Very Long Riverside Recreation Center Avenue-ro, Test-si, Example Province'
  assert.equal(title('Sample Park', longAddress), 'Sample Park — Public restroom · Test-si | Geupddong')
  assert.equal(title('17 LAKE-RO', '17 Lake-ro, Test-gu'), '17 LAKE-RO — Public restroom · Test-gu | Geupddong')
  assert.equal(title('Sample Park', null), 'Sample Park — Public restroom | Geupddong')
  const longName = 'Example Riverside Recreation Center'
  assert.equal(title(longName, '17 Lake-ro, Test-gu, Example Province'), longName + ' — Restroom · 17 Lake-ro')
  assert.ok(title(longName.repeat(2), longAddress).startsWith(longName.repeat(2)))
})

for (const [locale, label, allDay, holiday, diaper] of [
  ['ja', 'トイレ', '24時間利用可', '祝日は利用不可', 'おむつ交換台'],
  ['zh-CN', '厕所', '24小时开放', '节假日不开放', '尿布更换台'],
  ['zh-TW', '廁所', '24小時開放', '國定假日不開放', '尿布更換台'],
  ['zh-HK', '公廁', '24小時開放', '公眾假期休息', '尿布更換台'],
]) {
  const name = '水辺' + label
  const source = { name: '원문', translations: { [locale]: { name, roadAddress: '中央路12-3' } } }
  const title = fields => facilityMetadataText({ ...source, ...fields }, locale).title
  const confirmed = { status: 'CONFIRMED', sourceChanged: false, openingPolicy: 'ALWAYS', open24h: true, holidayPolicy: 'CLOSED' }

  test(`${locale} titles distinguish colocated facilities with complete confirmed hours or a listed fixture`, () => {
    const verified = title({ normalizedOpeningHours: confirmed, hasDiaperTable: 'Y' })
    assert.equal(verified, `${name} · 中央路12-3 · ${allDay} · ${holiday} | Geupddong`)
    assert.equal(title({ hasDiaperTable: 'Y' }), `${name} · 中央路12-3 · ${diaper} | Geupddong`)
    for (const patch of [{ status: 'REVIEW_REQUIRED' }, { status: 'PARSED' }, { sourceChanged: true }]) {
      assert.equal(title({ normalizedOpeningHours: { ...confirmed, ...patch }, openTimeDetail: '9시~18시' }), title({}))
    }
    assert.equal(title({ hasDiaperTable: 'N', maleDisabledToiletCount: 0, femaleChildToiletCount: -1 }), title({}))
    assert.notEqual(title({ maleChildToiletCount: 1 }), title({ femaleDisabledToiletCount: 1 }))
  })

  test(`${locale} long titles prefer a whole local address and never cut off holiday exceptions`, () => {
    const address = '東'.repeat(42) + '路11-2'
    const fields = { translations: { [locale]: { name: '架空公園', jibunAddress: address } }, normalizedOpeningHours: confirmed }
    const result = title(fields)
    assert.ok(result.includes(address) && result.includes(label) && [...result].length <= 65)
    assert.ok(!result.includes(allDay) || result.includes(holiday))
    assert.notEqual(result, title({ translations: { [locale]: { name: '架空公園', jibunAddress: address + '1' } } }))
    const numbered = title({ translations: { [locale]: { name: '中央路11', roadAddress: '中央路1' } } })
    assert.match(numbered, / · 中央路1 /)
    const long = '園'.repeat(68)
    assert.ok(title({ translations: { [locale]: { name: long, roadAddress: address } } }).startsWith(long))
  })
}

test('all facility languages keep translated visible names/addresses and one physical Place identity', () => {
  const detail = { id: 13144, name: '공학1호관', roadAddress: '대전광역시 유성구 대학로 99', jibunAddress: '', latitude: 36.3, longitude: 127.3,
    translations: Object.fromEntries(SUPPORTED_LOCALES.filter(l => l !== 'ko').map(locale => [locale, { name: `${locale} Building One`, roadAddress: `${locale} University Road 99`, jibunAddress: '' }])) }
  const ko = localizedPlaceData(detail, 'ko')
  for (const locale of SUPPORTED_LOCALES.filter(l => l !== 'ko')) {
    const copy = facilityMetadataText(detail, locale), place = localizedPlaceData(detail, locale)
    assert.ok(copy.title.includes(detail.translations[locale].name))
    assert.ok(copy.description.includes(detail.translations[locale].roadAddress))
    assert.equal(place.name, detail.translations[locale].name)
    assert.equal(place.address.streetAddress, detail.translations[locale].roadAddress)
    assert.equal(place['@id'], ko['@id'])
    assert.deepEqual(place.geo, ko.geo)
    assert.equal('openingHours' in place, false, 'Do not fabricate machine-readable schedules')
  }
})

test('foreign metadata and Place use a local lot number ahead of another language’s street address', () => {
  for (const locale of SUPPORTED_LOCALES.filter(l => l !== 'ko')) {
    const source = { id: 7, name: '모의관', roadAddress: '원문로 1', jibunAddress: '원문동 2',
      latitude: null, longitude: null, translations: {
        'zh-CN': { name: '简体名称', roadAddress: '简体路 3' },
        en: { name: 'Fallback', roadAddress: 'Backup Road 4' },
        [locale]: { name: 'Test', roadAddress: '  ', jibunAddress: '  Lot 12  ' },
      } }
    const original = structuredClone(source)
    const copy = facilityMetadataText(source, locale)
    assert.match(copy.title, /Lot 12/, locale)
    assert.match(copy.description, /Lot 12/, locale)
    assert.doesNotMatch(copy.description, /원문로|简体路|Backup Road/, locale)
    const place = localizedPlaceData(source, locale)
    assert.equal(place.address.streetAddress, 'Lot 12', locale)
    assert.equal(place.description, copy.description)
    assert.deepEqual(source, original)
  }
})

test('social image dimensions describe the actual asset, not an assumed OG size', () => {
  const metadata = socialMetadata('Title', 'Description', '/', 'ko')
  const [image] = metadata.openGraph.images
  const png = readFileSync(new URL(`../public${image.url}`, import.meta.url))
  assert.equal(image.width, png.readUInt32BE(16))
  assert.equal(image.height, png.readUInt32BE(20))
  assert.ok(image.alt)
})
