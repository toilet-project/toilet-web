import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { SUPPORTED_LOCALES } from '../src/i18n/locale.ts'
import { allDistricts, getProvince, polygonParts, regionBounds, regionName } from '../src/lib/regions.ts'

// The atlas has four decimal places. Fail the build if a new snapshot
// would lose precision. Each ring restarts at its absolute first point.
function encodeRing(ring) {
  let x = 0, y = 0
  const deltas = []
  for (const [longitude, latitude] of ring) {
    const nextX = Math.round(longitude * 10_000), nextY = Math.round(latitude * 10_000)
    assert.equal(nextX / 10_000, longitude)
    assert.equal(nextY / 10_000, latitude)
    deltas.push(nextX - x, nextY - y)
    x = nextX
    y = nextY
  }
  return deltas
}

// One public file for every location and language. Preserve atlas order
// because districtAt chooses the first polygon that contains the point.
export function homeDistrictAsset() {
  const districts = allDistricts().map(district => {
    const parent = getProvince(district.provinceCode)
    const { west, south, east, north } = regionBounds(district)
    return {
      code: district.code,
      names: SUPPORTED_LOCALES.map(locale => regionName(district, locale)),
      parents: SUPPORTED_LOCALES.map(locale => parent ? regionName(parent, locale) : ''),
      bounds: [west, south, east, north],
      parts: polygonParts(district.geometry).map(rings => rings.map(encodeRing)),
    }
  })
  const body = JSON.stringify({ version: 1, count: districts.length, districts })
  const hash = createHash('sha256').update(body).digest('hex').slice(0, 16)
  return { href: '/home-districts/' + hash + '.json', body }
}
