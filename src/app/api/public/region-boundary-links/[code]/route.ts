import { isLocale } from '../../../../../i18n/locale'
import { boundaryDistrictCodes, getBoundaryLinks } from '../../../../../server/boundaryLinks'

export const dynamic = 'force-dynamic'
const headers = { 'Cache-Control': 'private, no-store', 'X-Robots-Tag': 'noindex' }

export async function GET(request: Request, context: { params: Promise<{ code: string }> }) {
  const { code } = await context.params
  const locale = new URL(request.url).searchParams.get('locale') ?? 'ko'
  if (!boundaryDistrictCodes.includes(code) || !isLocale(locale))
    return Response.json({ error: 'Unknown district or locale' }, { status: 400, headers })
  return Response.json({ links: await getBoundaryLinks(code, locale) }, { headers })
}
