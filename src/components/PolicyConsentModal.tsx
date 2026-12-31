import { useLocale, useMessages } from '../i18n/context'
import { useEffect, useState } from 'react'
import { agreeToRequiredPolicies, fetchPolicies, type AuthProfile, type PolicyDocument, type PolicyKey } from '../api/auth'
import { RANKING_POLICY_PATH, rankingNickname } from '../api/rankingConsent'
import { finishSignup, signupRankingPolicy, validSignupNickname } from '../api/signup'
import { dismissRankingPrompt } from '../lib/rankingPrompt'
import { PolicyDisclosure } from './PolicyDisclosure'
import { accountError, policyTitle } from '../i18n/accountLabels'
import { rankingConsentText } from '../i18n/rankingConsent'
import { localizedPublicPath } from '../i18n/routes'
import { useHomeDialog } from './useHomeDialog'

function SignupRankingHelp({ onClose }: { onClose: () => void }) {
  const locale = useLocale(), t = useMessages()
  const copy = rankingConsentText(locale)
  const dialog = useHomeDialog()
  return <dialog ref={dialog} className="signup-ranking-help" aria-labelledby="signup-help-title"
    aria-describedby="signup-help-body" onCancel={onClose}
    onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <div>
      <h2 id="signup-help-title">{copy.signupHelpTitle}</h2>
      <p id="signup-help-body">{t('consent.rankingNote')}</p>
      <a href={localizedPublicPath(RANKING_POLICY_PATH, locale)!} target="_blank" rel="noopener noreferrer">{copy.policy} ↗</a>
      <button type="button" className="consent-submit" onClick={onClose}>{t('account.confirm')}</button>
    </div>
  </dialog>
}

export function PolicyConsentModal({ isNewRegistration, viewer, onSignupSaving, onComplete, onLogout }: {
  isNewRegistration: boolean
  viewer: AuthProfile
  onSignupSaving: (profile: AuthProfile | null) => void
  onComplete: (profile?: AuthProfile) => void
  onLogout: () => void
}) {
  const locale = useLocale(), t = useMessages()
  const [policies, setPolicies] = useState<PolicyDocument[]>([])
  const [checked, setChecked] = useState<Set<PolicyKey>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState<'all' | 'selected' | null>(null)
  const isSaving = saving !== null
  const [nickname, setNickname] = useState(viewer.displayName ?? '')
  const [helpOpen, setHelpOpen] = useState(false)
  const [incomplete, setIncomplete] = useState(false)
  const copy = rankingConsentText(locale)
  const ranking = isNewRegistration ? signupRankingPolicy(policies) : null
  const changed = nickname.trim() !== (viewer.displayName ?? '').trim()
  const invalid = isNewRegistration && changed && !validSignupNickname(nickname)
  const publicName = rankingNickname(nickname.trim().normalize('NFC'))

  useEffect(() => {
    let active = true
    void fetchPolicies().then(value => { if (active) setPolicies(value) }).catch((reason: unknown) => { if (active) setError(accountError(reason, locale, 'consent.loadError')) })
    return () => { active = false }
  }, [locale])

  const required = policies.filter(policy => policy.required && policy.key !== 'RANKING_PUBLICATION')
  const items = ranking ? [...required, ranking] : required
  const requiredChecked = required.length > 0 && required.every(policy => checked.has(policy.key))
  const canAgreeAll = !!ranking && required.length > 0
  const toggle = (key: PolicyKey) => setChecked((current) => {
    const next = new Set(current)
    if (next.has(key)) next.delete(key); else next.add(key)
    return next
  })

  const submit = async (mode: 'all' | 'selected') => {
    if (isSaving || invalid || !(mode === 'all' ? canAgreeAll : requiredChecked)) return
    const choice = ranking ? { enabled: mode === 'all' || checked.has(ranking.key), version: ranking.version } : undefined
    setSaving(mode); setError(null)
    let activated = false
    try {
      if (isNewRegistration) onSignupSaving(viewer)
      await agreeToRequiredPolicies(required.map((policy) => policy.key))
      activated = true
      if (!isNewRegistration) { onComplete(); return }
      onComplete(await finishSignup(viewer, nickname, choice))
    } catch (reason) {
      if (activated) {
        // Required terms already succeeded. Never resubmit them or silently
        // continue with the provider's name after a partial signup.
        dismissRankingPrompt()
        setIncomplete(true)
      } else {
        onSignupSaving(null)
        setError(accountError(reason, locale, 'consent.saveError'))
      }
    } finally { setSaving(null) }
  }

  if (incomplete) return <div className="consent-backdrop">
    <section className="consent-modal" role="alertdialog" aria-modal="true" aria-labelledby="signup-result">
      <p id="signup-result">{copy.signupCheck}</p>
      <button type="button" className="consent-submit" onClick={() => window.location.reload()}>{t('account.confirm')}</button>
    </section>
  </div>

  return <div className="consent-backdrop">
    <section className="consent-modal" role="dialog" aria-modal="true" aria-labelledby="consent-title">
      {isNewRegistration ? <>
        <header className="signup-header">
          <h1 id="consent-title">{t('consent.signupTitle')}</h1>
          <button type="button" disabled={isSaving} onClick={onLogout}>{t('auth.logout')}</button>
        </header>
        <div className="signup-nickname">
          <label htmlFor="signup-nickname">{copy.signupNickname}</label>
          <div className="signup-nickname-field">
            <input id="signup-nickname" value={nickname} placeholder={t('account.nickname')} autoComplete="nickname" minLength={2} maxLength={30}
              aria-describedby="signup-name-note" aria-invalid={invalid} disabled={isSaving}
              onChange={event => setNickname(event.target.value)} />
            <svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M4 15.5 16.5 3a2.1 2.1 0 0 1 3 0L21 4.5a2.1 2.1 0 0 1 0 3L8.5 20 3 21zM14 5.5 18.5 10" />
            </svg>
          </div>
          <div className="consent-ranking-note">
            <span id="signup-name-note">{copy.signupHint}</span>
            <button type="button" className="signup-help-trigger" aria-haspopup="dialog"
              aria-label={copy.signupHelpTitle} disabled={isSaving} onClick={() => setHelpOpen(true)}>
              <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
                <circle cx="10" cy="10" r="8" /><path d="M10 9v5M10 6v.2" />
              </svg>
              {copy.signupHelp}
            </button>
            {helpOpen && <SignupRankingHelp onClose={() => setHelpOpen(false)} />}
          </div>
          {invalid ? <p role="alert" className="consent-error">{t('account.nicknameInvalid')}</p>
            : ranking && publicName !== nickname.trim() && <p className="signup-fallback" role="status">
              {copy.nickname} <bdi>{publicName === '사용자' ? copy.fallback : publicName}</bdi>
            </p>}
        </div>
      </> : <>
        <p className="consent-eyebrow">{t('consent.update')}</p>
        <h1 id="consent-title">{t('consent.updateTitle')}</h1>
        <p className="consent-description">{t('consent.description')}</p>
      </>}
      {locale !== 'ko' && locale !== 'en' && <p className="consent-description" lang={locale}>{t('consent.koreanOriginal')}</p>}
      {!ranking && required.length > 0 && <label className="consent-all">
        <input type="checkbox" checked={requiredChecked} disabled={isSaving}
          onChange={event => setChecked(new Set(event.target.checked ? required.map(policy => policy.key) : []))} />
        <strong>{t('consent.all')}</strong>
      </label>}
      <div className={isNewRegistration ? 'consent-list signup-terms' : 'consent-list'}>
        {items.map(policy => {
          const title = policyTitle(locale, policy.key, policy.title)
          return <PolicyDisclosure key={`${policy.id}-${policy.version}-${policy.contentPath}`}
            title={policy.required ? t('consent.item', { title }) : copy.signupRanking}
            meta={`v${policy.version} · ${policy.effectiveAt}`} contentPath={policy.contentPath} version={policy.version}
            note={isNewRegistration && policy.key === 'AGE_14_PLUS' ? t('consent.ageNote') : undefined}
            selection={<label className="policy-consent-selection">
              <input type="checkbox" aria-label={policy.required ? t('consent.agreeItem', { title }) : copy.signupRanking}
                checked={saving === 'all' || checked.has(policy.key)} disabled={isSaving} onChange={() => toggle(policy.key)} />
            </label>} />
        })}
      </div>
      {!isNewRegistration && <p className="consent-age-note">{t('consent.ageNote')}</p>}
      {error && <p className="consent-error" role="alert">{error}</p>}
      <div className={ranking ? 'signup-actions' : undefined}>
        {ranking && <button type="button" className="signup-agree-all" disabled={!canAgreeAll || invalid || isSaving}
          aria-describedby="signup-all-note" onClick={() => void submit('all')}>
          {saving === 'all' ? t('common.saving') : copy.signupAll}
        </button>}
        <button type="button" className="consent-submit" disabled={!requiredChecked || invalid || isSaving}
          onClick={() => void submit('selected')}>{saving === 'selected' ? t('common.saving') : isNewRegistration ? copy.signupSubmit : t('consent.submit')}</button>
        {ranking && <small id="signup-all-note">{copy.signupAllNote}</small>}
      </div>
      {!isNewRegistration && <button type="button" className="consent-logout" disabled={isSaving} onClick={onLogout}>{t('consent.logout')}</button>}
    </section>
  </div>
}
