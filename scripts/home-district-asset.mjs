import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { stripTypeScriptTypes } from 'node:module'
import { SUPPORTED_LOCALES } from '../src/i18n/locale.ts'
import { allDistricts, getProvince, polygonParts, regionBounds, regionName } from '../src/lib/regions.ts'

// Include only the named top-level pure functions. Never inline the module's
// fetch, dynamic import, or any district data. Fail closed on source changes.
function publicFunctions(file, expected) {
  const source = readFileSync(new URL('../src/lib/' + file, import.meta.url), 'utf8').replaceAll('\r\n', '\n')
  const functions = [...source.matchAll(/^(?:export )?(function (\w+)\([^\n]*\{\n(?:  [^\n]*\n|\n)*})$/gm)]
    .filter(match => expected.includes(match[2]))
  assert.deepEqual(functions.map(match => match[2]), expected)
  return functions.map(match => match[1]).join('\n')
}

// The regular React lookup and the pre-hydration code use the same decoder,
// atlas order, and polygon test. The browser receives plain inline JS.
export function homeDistrictScript() {
  const source = [
    'function homeDistrictCode(data, longitude, latitude) {',
    'const SUPPORTED_LOCALES = ' + JSON.stringify(SUPPORTED_LOCALES),
    'const boundsByGeometry = new WeakMap()',
    publicFunctions('regionGeometry.ts', ['polygonParts', 'regionBounds', 'ringContains', 'regionContains']),
    publicFunctions('homeDistricts.ts', ['check', 'names', 'decodeDistricts', 'districtGeometry', 'districtLookup']),
    'return districtLookup(decodeDistricts(data))(longitude, latitude, "ko")?.code',
    '}',
  ].join('\n')
  const script = stripTypeScriptTypes(source)
  assert.doesNotMatch(script, /<\/script|<!--/i)
  assert.doesNotMatch(script, /\b(?:import|export|fetch|eval|Function|window|document)\b/)
  return script
}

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
