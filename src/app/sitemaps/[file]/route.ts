import { MAX_SHARD, sitemapXml } from '../../../lib/seo'
import { districtToiletHref } from '../../../lib/regionToiletPath'
import { districtForToilet } from '../../../lib/regions'
import { SUPPORTED_LOCALES } from '../../../i18n/locale'
import { ENGLISH_UI_ENABLED } from '../../../i18n/feature'
import { getSitemapEntries, sitemapUnavailable, xmlResponse } from '../../../server/sitemaps'

export async function GET(_request: Request, context: { params: Promise<{ file: string }> }) {
  const { file } = await context.params
  const match = /^(0|[1-9]\d*)(?:-(en|ja|zh-cn|zh-tw|zh-hk))?\.xml$/.exec(file)
  if (!match) return new Response(null, { status: 404 })
  const shard = Number(match[1])
  if (!Number.isSafeInteger(shard) || shard > MAX_SHARD) return new Response(null, { status: 404 })
  const locale = SUPPORTED_LOCALES.find(item => item.toLowerCase() === match[2]) ?? 'ko'
  if (locale !== 'ko' && !ENGLISH_UI_ENABLED) return new Response(null, { status: 404 })
  try {
    const entries = await getSitemapEntries(shard, locale)
    if (!entries.length) return new Response(null, { status: 404, headers: { 'Cache-Control': 'no-store' } })
    // A recorded district can outlive a move. Resolve with the same coordinates as the detail canonical.
    const hrefs = new Map<string, ReturnType<typeof districtToiletHref>>()
    return xmlResponse(sitemapXml(entries.map(({ id, longitude, latitude, name }) => {
      const code = latitude == null || longitude == null ? '' : districtForToilet(id, longitude, latitude)?.code ?? ''
      let href = hrefs.get(code)
      if (!href) {
        href = districtToiletHref(locale, code)
        hrefs.set(code, href)
      }
      // The sitemap API already returns the exact language's name.
      return href(id, name)
    })))
  } catch { return sitemapUnavailable() }
}
