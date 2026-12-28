import Link from 'next/link'
import type { Locale } from '../i18n/locale'
import { message } from '../i18n/messages'
import { localizedPublicPath } from '../i18n/routes'

export function MobileHomeLink({ locale, active = false }: { locale: Locale; active?: boolean }) {
  return <Link href={localizedPublicPath('/', locale)!} prefetch={false} aria-current={active ? 'page' : undefined}>
    <span className="mobile-nav-icon">
      <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor"
        strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M3 10.5 12 3l9 7.5V19a2 2 0 0 1-2 2h-4.5v-7h-5v7H5a2 2 0 0 1-2-2Z" />
      </svg>
    </span>
    <span>{message(locale, 'nav.home')}</span>
  </Link>
}
