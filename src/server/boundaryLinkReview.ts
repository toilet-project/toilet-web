import { createHash } from 'node:crypto'
import type { ToiletDetailResponse, ToiletMapItemResponse } from '../api/toilets'
import { districtForToilet } from '../lib/regions.ts'
import { publicMarkerRows } from './regionMarkerCache.ts'

type Review = Readonly<Record<string, string>>
type Detail = Pick<ToiletDetailResponse, 'id' | 'latitude' | 'longitude' | 'roadAddress' | 'jibunAddress' | 'region'>
type ReadDetail = (id: string) => Promise<Detail | null>

function digest(text: string) {
  return createHash('sha256').update(text).digest('hex')
}

export function markerKey({ id, latitude, longitude }: ToiletMapItemResponse) {
  return digest(['boundary-v1', id, latitude.toFixed(7), longitude.toFixed(7)].join('|'))
}

export function addressKey(detail: Detail) {
  const fields = [detail.roadAddress, detail.jibunAddress, detail.region?.sidoName, detail.region?.sigunguName]
  return digest(['address-v1', ...fields.map(value => (value ?? '').normalize('NFC').replace(/\s+/gu, ''))].join('|'))
}

/** Read public markers first. A stale detail can never introduce an absent or moved marker. */
export async function reviewedMarkers(value: unknown, checks: Review, assigned: (row: ToiletMapItemResponse) => boolean,
  readDetail: ReadDetail) {
  const candidates = publicMarkerRows(value).filter(row =>
    Object.hasOwn(checks, markerKey(row)) && !assigned(row) && !districtForToilet(row.id, row.longitude, row.latitude))
  const accepted: ToiletMapItemResponse[] = []
  // Only reviewed points reach the shared public detail cache. Bound cold reads independently of map loading.
  for (let start = 0; start < candidates.length; start += 4) {
    await Promise.all(candidates.slice(start, start + 4).map(async row => {
      try {
        const detail = await readDetail(String(row.id))
        if (detail?.id === row.id && detail.latitude === row.latitude && detail.longitude === row.longitude
          && addressKey(detail) === checks[markerKey(row)]) accepted.push(row)
      } catch {
        // Leave this link out until its current public address can be checked.
      }
    }))
  }
  return accepted
}
