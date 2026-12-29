export type MapPreview = { origin: string; token: string; expiresAt: number }

// The temporary server receives only fixed public cell bounds or public IDs.
// The secret binding never alters the base URL used for other API requests.
export function getMapPreview(request: Request, env = process.env): MapPreview | null {
  return getPublicPreview(request, env.SITE_INDEXABLE, env.MAP_PREVIEW_CONNECTION)
}

export function getPublicPreview(request: Request, indexable?: string, raw?: string): MapPreview | null {
  if (indexable !== 'false' || new URL(request.url).origin !== 'https://preview.geupddong.com')
    return null
  if (!raw) return null
  try {
    const { origin, token, expiresAt } = JSON.parse(raw)
    const expiry = Date.parse(expiresAt)
    const ttl = expiry - Date.now()
    if (typeof origin !== 'string' || !/^https:\/\/[a-z0-9]+(?:-[a-z0-9]+)+\.trycloudflare\.com$/.test(origin)
      || typeof token !== 'string' || !/^[a-f0-9]{64}$/.test(token)
      || typeof expiresAt !== 'string' || !(ttl > 0 && ttl <= 7_200_000)) return null
    return { origin, token, expiresAt: expiry }
  } catch { return null }
}
