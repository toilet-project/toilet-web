'use client'

import type { ReactNode } from 'react'
import Link from 'next/link'
import { useLocale } from '../i18n/context'
import { startMapNavigation } from '../lib/mapStartup'

export function HomeMapLink({ href, className, children }: { href: string; className: string; children: ReactNode }) {
  const locale = useLocale()
  return <Link href={href} className={className} prefetch={false} onNavigate={() => startMapNavigation(locale)}>
    {children}
  </Link>
}
