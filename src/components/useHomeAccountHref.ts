import { useEffect, useState } from 'react'
import { useLocale } from '../i18n/context'
import { localizedPublicPath } from '../i18n/routes'
import { mobileAccountHref } from '../lib/accountNavigation'
import { MOBILE_LAYOUT_QUERY } from '../lib/responsiveLayout'

export function useHomeAccountHref() {
  const locale = useLocale()
  const [mobile, setMobile] = useState(false)
  useEffect(() => {
    const layout = window.matchMedia(MOBILE_LAYOUT_QUERY)
    const resize = () => setMobile(layout.matches)
    resize()
    layout.addEventListener('change', resize)
    return () => layout.removeEventListener('change', resize)
  }, [])
  return (view: 'achievements' | 'experience') => mobile
    ? mobileAccountHref(localizedPublicPath('/map', locale)!, view)
    : localizedPublicPath('/account?view=' + view, locale)!
}
