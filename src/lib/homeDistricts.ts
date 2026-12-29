import { SUPPORTED_LOCALES, type Locale } from '../i18n/locale.ts'
import { regionContains, type Position, type RegionGeometry } from './regionGeometry.ts'

type District = {
  code: string
  names: string[]
  parents: string[]
  bounds: number[]
  parts: number[][][]
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new Error('Invalid home districts')
}

function names(value: unknown): value is string[] {
  return Array.isArray(value) && value.length === SUPPORTED_LOCALES.length
    && value.every(name => typeof name === 'string')
}

export function decodeDistricts(value: unknown): District[] {
  check(value && typeof value === 'object' && 'version' in value && value.version === 1
    && 'districts' in value && Array.isArray(value.districts) && value.districts.length > 0
    && 'count' in value && value.districts.length === value.count)
  for (const district of value.districts) {
    check(district && typeof district.code === 'string' && /^\d{5}$/.test(district.code)
      && names(district.names) && names(district.parents)
      && Array.isArray(district.bounds) && district.bounds.length === 4 && district.bounds.every(Number.isFinite)
      && Array.isArray(district.parts) && district.parts.length)
    for (const part of district.parts) {
      check(Array.isArray(part) && part.length)
      for (const ring of part) check(Array.isArray(ring) && ring.length >= 8 && ring.length % 2 === 0
        && ring.every(Number.isSafeInteger))
    }
  }
  return value.districts
}

export function districtGeometry(district: District): RegionGeometry {
  const coordinates = district.parts.map(part => part.map(ring => {
    const points: Position[] = []
    let x = 0, y = 0
    for (let i = 0; i < ring.length; i += 2) {
      x += ring[i]
      y += ring[i + 1]
      points.push([x / 10_000, y / 10_000])
    }
    return points
  }))
  return { type: 'MultiPolygon', coordinates }
}

// Expand only the few polygons whose envelopes contain the current point.
export function districtLookup(districts: District[]) {
  return (longitude: number, latitude: number, locale: Locale) => {
    if (!Number.isFinite(longitude) || !Number.isFinite(latitude)) return null
    for (const district of districts) {
      const [west, south, east, north] = district.bounds
      if (longitude < west || longitude > east || latitude < south || latitude > north) continue
      if (!regionContains({ geometry: districtGeometry(district) }, longitude, latitude)) continue
      const i = SUPPORTED_LOCALES.indexOf(locale)
      return { code: district.code, name: district.names[i], parent: district.parents[i] }
    }
    return null
  }
}

export async function loadHomeDistricts(signal: AbortSignal) {
  const href = document.querySelector<HTMLMetaElement>('meta[name="home-districts"]')?.content
  if (href && /^\/home-districts\/[0-9a-f]{16}\.json$/.test(href)) {
    try {
      const data = await (window.__homeDistricts ?? fetch(href, {
        credentials: 'omit', signal: AbortSignal.any([signal, AbortSignal.timeout(3000)]),
      }).then(response => response.ok ? response.json() : null))
      signal.throwIfAborted()
      return districtLookup(decodeDistricts(data))
    } catch {
      signal.throwIfAborted()
      // A previous deployment's asset may no longer exist. Use the atlas below.
    }
  }
  const { districtAt, getProvince, regionName } = await import('./regions.ts')
  return (longitude: number, latitude: number, locale: Locale) => {
    const district = districtAt(longitude, latitude)
    if (!district) return null
    const province = getProvince(district.provinceCode)
    return { code: district.code, name: regionName(district, locale), parent: province && regionName(province, locale) }
  }
}
