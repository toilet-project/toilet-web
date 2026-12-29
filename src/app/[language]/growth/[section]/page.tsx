import '../../../applicationStyles'
import { growthMetadata } from '../../../../i18n/growthPageSeo'
import { ENGLISH_UI_ENABLED } from '../../../../i18n/feature'
import { asianLocaleForSegment } from '../../../../i18n/asianRoutes'
import { notFound } from 'next/navigation'
import { SiteHeader } from '../../../../components/SiteHeader'
import { SiteFooter } from '../../../../components/SiteFooter'
import { GrowthGuide } from '../../../../components/growth/GrowthGuide'
type Props = { params: Promise<{ language: string; section: string }> }

async function guideParams(params: Props['params']) {
  const { language, section } = await params
  const locale = language === 'en' ? 'en' : asianLocaleForSegment(language)
  if (!ENGLISH_UI_ENABLED || !locale || (section !== 'ranks' && section !== 'levels')) notFound()
  return { locale, section } as const
}

export async function generateMetadata({ params }: Props) {
  const { section, locale } = await guideParams(params)
  return growthMetadata(section, locale)
}

export default async function Page({ params }: Props) {
  const { section } = await guideParams(params)
  return <div className="region-site-shell is-growth-guide-page"><SiteHeader path={`/growth/${section}`} /><GrowthGuide page={section} /><SiteFooter /></div>
}
