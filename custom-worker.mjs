import handler from './.open-next/worker.js'
import { protectNavigationResponse, homeDocument, mapDocument } from './worker-cache-policy.mjs'
import { reviewVerificationResponse } from './review-verification-proxy.mjs'
import { reportPreviewResponse } from './report-preview-proxy.mjs'
import { placeSearchResponse } from './place-search-worker.mjs'
import { mapProviderConfigResponse } from './map-provider-worker.mjs'
import { regionMarkersResponse } from './region-markers-worker.ts'
import { mapViewportResponse } from './src/server/mapViewportHandler.ts'
import { homePreviewResponse } from './src/server/homePreviewHandler.ts'
import { runScheduledIndexNow } from './indexnow-dispatch.mjs'
import { withHomeServerTiming } from './home-server-timing.mjs'
import { facilityRedirectResponse } from './facility-redirect.mjs'

export default {
  scheduled(_controller, env, ctx) {
    ctx.waitUntil(runScheduledIndexNow(env, request => handler.fetch(request, env, ctx)))
  },
  async fetch(request, env, ctx) {
    if (env.SITE_INDEXABLE === 'false' && env.PREVIEW_FACILITY_REDIRECTS) {
      const redirect = await facilityRedirectResponse(request, env)
      if (redirect) return redirect
    }
    if (env.SITE_INDEXABLE === 'false' && request.method === 'GET' && new URL(request.url).pathname === '/api/home-preview') {
      return homePreviewResponse(request, env)
    }
    if (request.method === 'POST' && new URL(request.url).pathname === '/api/map-viewport') {
      return mapViewportResponse(request, env, () => ({
        bucket: env.PUBLIC_TOILET_DATA_CACHE_R2,
        waitUntil: job => ctx.waitUntil(job),
      }))
    }
    const reportPreview = await reportPreviewResponse(request, env)
    if (reportPreview) return reportPreview
    const regionMarkers = await regionMarkersResponse(request, env)
    if (regionMarkers) return regionMarkers
    const mapProviderConfig = mapProviderConfigResponse(request, env)
    if (mapProviderConfig) return mapProviderConfig
    const placeSearch = await placeSearchResponse(request, env)
    if (placeSearch) return placeSearch
    const verification = await reviewVerificationResponse(request, env)
    if (verification) return verification
    const response = await withHomeServerTiming(request, env, ctx, async (input, bindings, context) => {
      const document = homeDocument(input, bindings) ?? mapDocument(input, bindings)
      return await document ?? handler.fetch(input, bindings, context)
    })
    // OpenNext initializes this from the compiled deploymentId during fetch.
    // Never use the client's x-deployment-id to identify a server response.
    return protectNavigationResponse(request, response, process.env.DEPLOYMENT_ID)
  },
}
export { DOQueueHandler } from './.open-next/worker.js'
