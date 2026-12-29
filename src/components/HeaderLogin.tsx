import { message } from '../i18n/messages'
import type { Locale } from '../i18n/locale'

/** The startup shell and pending session reserve the exact localized button width. */
export function HeaderLogin({ locale, onClick }: { locale: Locale; onClick?: () => void }) {
  const label = message(locale, 'auth.loginShort')
  if (!onClick) return <span className="site-header-login header-login-placeholder" aria-hidden="true">{label}</span>
  const title = message(locale, 'auth.login')
  return <button type="button" className="site-header-login" onClick={onClick}
    aria-label={title} title={title} aria-haspopup="dialog">{label}</button>
}
