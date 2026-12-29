import '../../applicationStyles'
import { growthMetadata } from '../../../i18n/growthPageSeo'
import { notFound } from 'next/navigation'
import { SiteHeader } from '../../../components/SiteHeader'
import { SiteFooter } from '../../../components/SiteFooter'
import { GrowthGuide } from '../../../components/growth/GrowthGuide'
type Props = { params: Promise<{ section: string }> }

async function guideSection(params: Props['params']) {
  const { section } = await params
  if (section !== 'ranks' && section !== 'levels') notFound()
  return section
}

export async function generateMetadata({ params }: Props) {
  return growthMetadata(await guideSection(params), 'ko')
}

export default async function Page({ params }: Props) {
  const section = await guideSection(params)
  return <div className="region-site-shell is-growth-guide-page"><SiteHeader path={`/growth/${section}`} /><GrowthGuide page={section} /><SiteFooter /></div>
}
