'use client'

import { useLayoutEffect, useRef } from 'react'
import { startSocialLogin } from '../api/auth'
import { useLocale, useMessages } from '../i18n/context'
import { localizedPublicPath } from '../i18n/routes'
import { BrandWordmark } from './BrandWordmark'

export type LoginPurpose = 'general' | 'report' | 'my-reports' | 'review'

export function LoginDialog({ purpose, returnHome = false, onClose }: {
  purpose: LoginPurpose
  returnHome?: boolean
  onClose: () => void
}) {
  const t = useMessages(), locale = useLocale()
  const title = t('auth.title')
  const description = t(({ review: 'review.loginRequired', 'my-reports': 'auth.reportsLogin', report: 'auth.reportLogin', general: 'auth.intro' } as const)[purpose])
  const dialog = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])
  const onLogin = (provider: 'google' | 'kakao') => startSocialLogin(provider, returnHome ? locale : undefined)
  return <dialog ref={dialog} className={purpose === 'general' ? 'login-modal-backdrop login-page' : 'login-modal-backdrop'}
    aria-labelledby="login-modal-title" aria-describedby="login-modal-description"
    onCancel={event => { event.preventDefault(); onClose() }}
    onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="login-modal">
      <button type="button" className="login-modal-close" onClick={onClose} aria-label={t('auth.close')}>×</button>
      <span className="brand login-brand" aria-label={locale === 'ko' ? '급똥' : 'Geupddong'}><BrandWordmark locale={locale} withSymbol /></span>
      <h1 id="login-modal-title">{title}</h1>
      <p id="login-modal-description">{description}</p>
      <button type="button" className="social-login google-login" onClick={() => onLogin('google')}>{t('auth.google')}</button>
      <button type="button" className="social-login kakao-login" onClick={() => onLogin('kakao')}>{t('auth.kakao')}</button>
      <p className="login-policy-note">{t('auth.ageNote')}</p>
      <nav className="login-policy-links"><a href={localizedPublicPath('/policies/terms', locale)!} target="_blank" rel="noreferrer">{t('policy.terms')}</a><a href={localizedPublicPath('/policies/privacy', locale)!} target="_blank" rel="noreferrer">{t('policy.privacy')}</a></nav>
    </section>
  </dialog>
}
