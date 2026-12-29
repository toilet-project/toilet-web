import { notFound } from 'next/navigation'
import { HomePage } from '../../components/HomePage'
import { ENGLISH_UI_ENABLED } from '../../i18n/feature'
import { homeMetadata } from '../../i18n/pageSeo'

export const metadata = { ...homeMetadata('en'), applicationName: 'Geupddong', robots: { index: false, follow: false } }

export default function Page() {
  if (!ENGLISH_UI_ENABLED) notFound()
  return <HomePage locale="en" />
}
