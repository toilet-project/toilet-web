import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import { MapRouteBridge } from '../../../../components/MapRouteBridge'
import { asianLocaleForSegment } from '../../../../i18n/asianRoutes'
import { mapMetadata } from '../../../../i18n/mapPageSeo'

type Props = { params: Promise<{ language: string }> }

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const locale = asianLocaleForSegment((await params).language)
  if (!locale) notFound()
  return mapMetadata(locale)
}

export default async function MapPage({ params }: Props) {
  const locale = asianLocaleForSegment((await params).language)
  if (!locale) notFound()
  return <MapRouteBridge locale={locale} />
}
