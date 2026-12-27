import { mapViewportResponse } from '../../../server/mapViewportHandler.ts'
import type { R2BucketLike } from '../../../server/sharedToiletCache'

export const runtime = 'nodejs'

export async function POST(request: Request) {
  return mapViewportResponse(request, process.env, async () => {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare')
    const { env, ctx } = await getCloudflareContext({ async: true })
    return {
      bucket: (env as Record<string, unknown>).PUBLIC_TOILET_DATA_CACHE_R2 as R2BucketLike | undefined,
      waitUntil: ctx?.waitUntil ? job => ctx.waitUntil(job) : undefined,
    }
  })
}
