import { notFound } from 'next/navigation'
import { HomePage } from '../../components/HomePage'
import { asianLocaleForSegment } from '../../i18n/asianRoutes'
import { ENGLISH_UI_ENABLED } from '../../i18n/feature'
import { homeMetadata } from '../../i18n/pageSeo'

type Props = { params: Promise<{ language: string }> }

export function generateStaticParams() {
  return ENGLISH_UI_ENABLED ? ['ja', 'zh-cn', 'zh-tw', 'zh-hk'].map(language => ({ language })) : []
}

async function homeLocale(params: Props['params']) {
  const locale = asianLocaleForSegment((await params).language)
  if (!ENGLISH_UI_ENABLED || !locale) notFound()
  return locale
}

export async function generateMetadata({ params }: Props) {
  return { ...homeMetadata(await homeLocale(params)), applicationName: 'Geupddong', robots: { index: false, follow: false } }
}

export default async function Page({ params }: Props) {
  return <HomePage locale={await homeLocale(params)} />
}
