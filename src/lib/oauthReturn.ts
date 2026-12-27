import { isLocale, type Locale } from '../i18n/locale.ts'
import { localizedPublicPath } from '../i18n/routes.ts'

// A fixed language marker can only select one of the site's six home paths.
// It contains no member identity, credentials, original page or redirect URL.
export const HOME_LOGIN_COOKIE = 'geupddong_home_login'

export function loginReturnCookie(home: Locale | undefined, secure: boolean) {
  return `${HOME_LOGIN_COOKIE}=${home ?? ''}; Path=/; Max-Age=${home ? 900 : 0}; SameSite=Lax${secure ? '; Secure' : ''}`
}

export function homeLoginTarget(callback: URL, marker: unknown) {
  if (!isLocale(marker) || callback.pathname !== '/') return null
  if (callback.search === '?login=success' || callback.search === '?login=failed')
    return localizedPublicPath('/', marker)
  // Retain the existing consent screen, including the user's language. Admin and
  // recovery callbacks always follow their own paths.
  if (callback.search === '?login=success&consent=required')
    return localizedPublicPath('/map?login=success&consent=required&afterConsent=home', marker)
  return null
}

// Only the approved preview origin requests preview return. Never send an arbitrary URL.
export function socialLoginPath(provider: 'google' | 'kakao', origin: string) {
  const query = origin === 'https://preview.geupddong.com' ? '?returnTo=preview' : ''
  return `/api/v1/auth/login/${provider}${query}`
}
