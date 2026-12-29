import 'server-only'
import { cache } from 'react'
import { unstable_cache } from 'next/cache'
import { connection } from 'next/server'
import type { ToiletDetailResponse } from '../api/toilets'
import { parseToiletId } from '../lib/toiletRoute'
import { reviewVerificationResponse } from '../../review-verification-proxy.mjs'
import { getSharedToiletBucket, readThroughSharedToiletCache, sanitizePublicToiletDetail } from './sharedToiletCache'

async function fetchPublicToiletOrigin(url: string, id: number): Promise<ToiletDetailResponse | null> {
  // Never persist HTTP 200 bytes before validating the public detail contract.
  const response = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(10_000) })
  if (response.status === 404) return null
  if (response.status !== 200) throw new Error(`Public toilet detail unavailable (${response.status})`)
  return sanitizePublicToiletDetail(await response.json(), id)
}

class MissingPublicToilet extends Error {}

async function readPublicToiletFallback(url: string, id: number) {
  const read = unstable_cache(async () => {
    const detail = await fetchPublicToiletOrigin(url, id)
    // Only R2 has a short negative TTL. Do not store a 404 for 30 days.
    if (detail === null) throw new MissingPublicToilet()
    return detail
  }, ['public-toilet-v1', url], { revalidate: 2_592_000, tags: [`toilet:${id}`] })
  try { return await read() }
  catch (error) {
    if (error instanceof MissingPublicToilet) return null
    throw error
  }
}

// Public data only: never forward visitor cookies/Authorization into this shared cache.
export const getToilet = cache(async (rawId: string): Promise<ToiletDetailResponse | null> => {
  const id = parseToiletId(rawId)
  if (id === null) return null
  const verification = process.env.NEXT_PUBLIC_REVIEW_API_ENABLED === 'true'
    && process.env.NEXT_PUBLIC_API_BASE_URL === 'https://preview.geupddong.com/__review-verification'
  let response: Response
  if (verification) {
    // Never use the live facility API or shared cache for a synthetic acceptance page, including SSR.
    await connection()
    const { getCloudflareContext } = await import('@opennextjs/cloudflare')
    const { env } = await getCloudflareContext({ async: true })
    const result = await reviewVerificationResponse(new Request(`https://preview.geupddong.com/__review-verification/api/v1/toilets/${id}`), env)
    if (!result) throw new Error('Synthetic fixture unavailable')
    if (!result.ok && result.status !== 404) {
      const code = (await result.clone().json().catch(() => null))?.error?.code
      if (['REVIEW_VERIFICATION_CONFIG_INVALID', 'REVIEW_VERIFICATION_FORWARD_FAILED'].includes(code)) console.error(code)
    }
    response = result
  } else {
    // Only binding failures need a fallback here. The cache already handles
    // R2 failures, stale data and concurrent updates. Never retry origin errors.
    const bucket = await getSharedToiletBucket().catch(error => {
      console.error('Shared toilet cache binding unavailable', error)
      return null
    })
    const origin = process.env.TOILET_API_ORIGIN || 'https://api.geupddong.com'
    const url = `${origin.replace(/\/$/, '')}/api/v1/toilets/${id}`
    // Next may serve stale data during revalidation. Never promote that result
    // into a fresh R2 record on a miss, expiry or signed invalidation.
    const readFallback = () => readPublicToiletFallback(url, id)
    return bucket ? readThroughSharedToiletCache({ bucket, toiletId: id,
      fetchOrigin: () => fetchPublicToiletOrigin(url, id), readFallback }) : readFallback()
  }
  if (response.status === 404) return null
  if (!response.ok) throw new Error(`Public toilet detail unavailable (${response.status})`)
  const detail = await response.json() as ToiletDetailResponse
  if (detail?.id !== id || typeof detail.name !== 'string' || !detail.name.trim()) throw new Error('Invalid toilet detail response')
  return detail
})
