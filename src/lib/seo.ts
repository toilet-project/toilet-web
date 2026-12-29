import type { ToiletDetailResponse } from '../api/toilets.ts'
import { getDisplayAddress } from './address.ts'
import { formatNormalizedOpeningHours } from './detailFormatting.ts'
import { regionLabel, toiletCoordinates } from './toiletRoute.ts'
import { regionToiletPath } from './regionToiletPath.ts'
import { SITE_ORIGIN } from './robotsPolicy.ts'

export { SITE_ORIGIN, robotsPolicy } from './robotsPolicy.ts'
export const SITEMAP_SIZE = 10_000
export const MAX_SHARD = Math.floor((Number.MAX_SAFE_INTEGER - 1) / SITEMAP_SIZE)

// Keep the original name on the page, in Place and in the canonical URL.
export function toiletMetadataText(detail: ToiletDetailResponse) {
  const sourceName = detail.name.trim().replace(/\s+/gu, ' ')
  const shortened = [...sourceName].length > 38 ? [...sourceName].slice(0, 37).join('') + '…' : sourceName
  const name = /화\s*장\s*실/u.test(shortened) ? shortened : [shortened, '화장실'].filter(Boolean).join(' ')
  const region = regionLabel(detail.region)
  const address = getDisplayAddress(detail.roadAddress, detail.jibunAddress).replace(/\s+/gu, ' ')
  const hours = detail.normalizedOpeningHours
  // Don't infer real-time opening or 24-hour access from unreviewed free text.
  const schedule = hours?.status === 'CONFIRMED' && hours.sourceChanged === false
    && (hours.openingPolicy !== 'SCHEDULED' || Array.isArray(hours.schedules))
    ? formatNormalizedOpeningHours(hours, 'ko') : ''
  const heading = `${name} 위치·${schedule ? '개방시간' : '편의시설'}`
  // A whole road address distinguishes names shared by multiple locations in one district.
  const qualifier = [address, region].find(value => value && !name.includes(value) && [...`${heading} | ${value} | 급똥`].length <= 65)
  const title = qualifier ? `${heading} | ${qualifier}` : heading
  const features = [detail.hasDiaperTable === 'Y' && '기저귀 교환대', detail.hasEmergencyBell === 'Y' && '비상벨']
    .filter(Boolean).join('·')
  // Prefer the complete address. If space is tight, keep the district and never cut a schedule in half.
  const fits = (text: string) => [...text].length <= 80
  const location = [address, region].find(value => value && fits(`${name} · ${value}`))
  let description = location ? `${name} · ${location}` : name
  for (const fact of [schedule, features && `${features} 설치`]) {
    if (fact && fits(`${description} · ${fact}`)) description += ` · ${fact}`
  }
  if (fits(`${description}. 지도에서 위치와 이용 정보를 확인하세요.`))
    description += '. 지도에서 위치와 이용 정보를 확인하세요.'
  return { title, description }
}

export function placeData(detail: ToiletDetailResponse) {
  const address = getDisplayAddress(detail.roadAddress, detail.jibunAddress)
  const coords = toiletCoordinates(detail)
  const region = detail.region
  const url = encodeURI(SITE_ORIGIN + regionToiletPath(detail))
  return {
    '@context': 'https://schema.org', '@type': 'Place',
    '@id': `${url}#place`,
    url, name: detail.name,
    ...(address ? { address: { '@type': 'PostalAddress', streetAddress: address, addressCountry: 'KR',
      ...(region?.sidoName ? { addressRegion: region.sidoName } : {}),
      ...(region?.sigunguName ? { addressLocality: region.sigunguName } : {}),
    } } : {}),
    ...(coords ? { geo: { '@type': 'GeoCoordinates', ...coords } } : {}),
  }
}

export function safeJsonLd(value: unknown) {
  return JSON.stringify(value).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
}

export function sitemapXml(paths: string[], index = false) {
  const escape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
  const root = index ? 'sitemapindex' : 'urlset'
  const item = index ? 'sitemap' : 'url'
  return `<?xml version="1.0" encoding="UTF-8"?><${root} xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${paths.map(path => `<${item}><loc>${escape(encodeURI(SITE_ORIGIN + path))}</loc></${item}>`).join('')}</${root}>`
}

export function validateSitemapIds(value: unknown, shard?: number): number[] {
  const max = shard === undefined ? 49_999 : SITEMAP_SIZE
  if (!Array.isArray(value) || value.length > max) throw new Error('Invalid sitemap response')
  let previous = -1
  for (const id of value) {
    if (!Number.isSafeInteger(id) || id <= previous || (shard === undefined
      ? id < 0 || id > MAX_SHARD
      : id <= shard * SITEMAP_SIZE || id > Math.min((shard + 1) * SITEMAP_SIZE, Number.MAX_SAFE_INTEGER))) {
      throw new Error('Invalid sitemap response')
    }
    previous = id
  }
  return value
}
