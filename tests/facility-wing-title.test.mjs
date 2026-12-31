import assert from 'node:assert/strict'
import test from 'node:test'

process.env.NEXT_PUBLIC_ENGLISH_UI_ENABLED = 'true'
const { facilityMetadata } = await import('../src/server/facilityMetadata.ts')
const { facilityMetadataText, localizedPlaceData } = await import('../src/i18n/pageSeo.ts')

const city = { sigunguCode: '41450', sigunguName: '예시시' }
const district = { sigunguCode: '28275', sigunguName: '예시구' }
function example(region, name, locale, translation) {
  return { id: 7, latitude: 37.5665, longitude: 126.978, region, dataSource: 'PUBLIC_DATA',
    name, roadAddress: '예시시 예시구 검증로 1', jibunAddress: '예시시 예시구 검증동 1',
    translations: { [locale]: { name: translation, roadAddress: '大樓路12-3' } } }
}

for (const [locale, region, name, before, after] of [
  ['zh-HK', city, '예시시청 본관 3층', '示例市政府大樓3樓', '示例市政府主樓3樓'],
  ['zh-HK', city, '예시시청 별관동 3층', '示例市政府大樓3樓', '示例市政府附樓3樓'],
  ['zh-CN', district, '예시구청 본관', '示例区办公大楼', '示例区办公主楼'],
  ['zh-TW', district, '예시구청 본관', '示例區辦公大樓', '示例區辦公主樓'],
]) {
  test(`only the title and share titles distinguish the reviewed wing in ${locale} (${after})`, () => {
    const detail = example(region, name, locale, before)
    const original = structuredClone(detail)
    const base = facilityMetadataText(detail, locale)
    const meta = facilityMetadata(detail, locale)
    const title = base.title.replace(before, after)
    assert.ok(title.startsWith(after))
    assert.deepEqual([meta.title.absolute, meta.openGraph.title, meta.twitter.title], [title, title, title])
    assert.equal(meta.description, base.description)
    assert.ok(meta.alternates.canonical.endsWith(before))
    assert.equal(meta.alternates.languages[locale], meta.alternates.canonical)
    assert.equal(meta.openGraph.url, meta.alternates.canonical)
    assert.equal(localizedPlaceData(detail, locale).name, before)
    assert.equal(facilityMetadata(detail, locale, true).title.absolute, base.title)
    assert.deepEqual(detail, original)
  })
}

test('other floors, ambiguous or changed names, other regions and incomplete translations stay untouched', () => {
  const hk = example(city, '예시시청 본관 3층', 'zh-HK', '示例市政府大樓3樓')
  for (const item of [
    { ...hk, name: '예시시청 별관 3층' }, { ...hk, name: '예시시청 본관 2층' },
    { ...hk, region: null }, { ...hk, dataSource: 'USER' },
    { ...hk, region: { ...city, sigunguCode: '00000' } },
    example(city, hk.name, 'zh-HK', '示例市政府大樓2樓'),
    example(city, hk.name, 'zh-HK', '示例市政府主樓3樓'),
    example(city, hk.name, 'zh-CN', '示例市政府大樓3樓'),
    { ...hk, translations: { 'zh-HK': { name: '示例市政府大樓3樓' } } },
    example(district, '예시구청 별관', 'zh-CN', '示例区办公大楼'),
    example(district, '다른구청 본관', 'zh-CN', '示例区办公大楼'),
    example(district, '예시구청 화장실', 'zh-TW', '示例區辦公大樓'),
  ]) {
    for (const locale of ['zh-HK', 'zh-CN', 'zh-TW']) {
      assert.equal(facilityMetadata(item, locale).title.absolute, facilityMetadataText(item, locale).title)
    }
  }
})
