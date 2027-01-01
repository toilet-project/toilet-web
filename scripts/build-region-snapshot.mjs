import { readFile, writeFile } from 'node:fs/promises'
import { regionContains } from '../src/lib/regionGeometry.ts'
import { publicMarkerRows } from '../src/server/regionMarkerCache.ts'

const file = name => new URL('../data/regions/' + name + '.json', import.meta.url)
const read = async name => JSON.parse(await readFile(file(name), 'utf8'))

export function buildSnapshot(response, precise, simplified, generatedAt) {
  const rows = publicMarkerRows(response)
  if (!rows.length) throw new Error('Empty national marker response')
  const counts = Object.fromEntries(precise.map(area => [area.properties.sgg, 0]))
  const codes = new Set(simplified.map(area => area.properties.sgg))
  if (!precise.length || precise.length !== Object.keys(counts).length || simplified.length !== precise.length
    || codes.size !== precise.length || Object.keys(counts).some(code => !/^\d{5}$/.test(code) || !codes.has(code)))
    throw new Error('Mismatched district boundaries')

  const names = {}, projection = [], overrides = {}
  let unassigned = 0
  for (const { id, name, latitude, longitude } of rows) {
    const contains = area => regionContains(area, longitude, latitude)
    const matches = precise.filter(contains)
    if (matches.length > 1) throw new Error('Ambiguous precise district assignment')
    const code = matches[0]?.properties.sgg ?? null
    const clientCode = simplified.find(contains)?.properties.sgg ?? null
    if (code !== clientCode) overrides[id] = [code, latitude, longitude]
    if (!code) { unassigned++; continue }
    counts[code]++
    names[id] = [code, name]
    projection[id] = code
  }
  if (Object.keys(names).length + unassigned !== rows.length || unassigned === rows.length)
    throw new Error('Invalid regional coverage')
  return {
    'toilet-district': names,
    'toilet-district-codes': projection,
    'toilet-boundary-overrides': overrides,
    counts: { generatedAt, sourceCount: rows.length, unassigned, counts },
  }
}

export function needsRefresh(generatedAt, now = Date.now()) {
  const age = now - Date.parse(generatedAt)
  return !Number.isFinite(age) || age < 0 || age >= 24 * 60 * 60 * 1000
}

async function refresh() {
  const url = new URL('/api/v1/toilets', process.env.REGION_SOURCE_API ?? 'https://api.geupddong.com')
  for (const [name, value] of Object.entries({ southLat: 33, northLat: 39, westLng: 124, eastLng: 132, zoom: 8, includeList: true }))
    url.searchParams.set(name, String(value))
  const response = await fetch(url, { signal: AbortSignal.timeout(60_000) })
  if (!response.ok) throw new Error('Public toilet read failed, HTTP ' + response.status)
  const snapshot = buildSnapshot(await response.json(), (await read('sgg-precise')).features,
    (await read('sgg')).features, new Date().toISOString())
  for (const [name, value] of Object.entries(snapshot)) await writeFile(file(name), JSON.stringify(value) + '\n')
  const { sourceCount, unassigned } = snapshot.counts
  console.log('Regional snapshot assigned', sourceCount - unassigned, 'of', sourceCount, 'public markers,', unassigned, 'outside boundaries.')
}

if (import.meta.main) {
  // Reuse the reviewed snapshot for same-day candidates. Offline local builds
  // use the checked-in snapshot. A failed refresh must stop a release build.
  const release = process.env.SITE_INDEXABLE === 'true' || process.env.REVIEW_LIVE_PREVIEW_APPROVED === 'true'
  if (!process.argv.includes('--build') || (release && needsRefresh((await read('counts')).generatedAt))) await refresh()
}
