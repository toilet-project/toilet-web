import { useLocale, useMessages } from '../i18n/context'
import { useEffect, useMemo, useState } from 'react'
import { agreeToRequiredPolicies, fetchPolicies, type AuthProfile, type PolicyDocument, type PolicyKey } from '../api/auth'
import { RANKING_POLICY_PATH, rankingNickname } from '../api/rankingConsent'
import { finishSignup, signupRankingPolicy, validSignupNickname } from '../api/signup'
import { dismissRankingPrompt } from '../lib/rankingPrompt'
import { PolicyDisclosure } from './PolicyDisclosure'
import { accountError, policyTitle } from '../i18n/accountLabels'
import { rankingConsentText } from '../i18n/rankingConsent'
import { localizedPublicPath } from '../i18n/routes'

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
  const [isSaving, setIsSaving] = useState(false)
  const [nickname, setNickname] = useState(viewer.displayName ?? '')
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

  const required = useMemo(() => policies.filter(policy => policy.required && policy.key !== 'RANKING_PUBLICATION'), [policies])
  const allChecked = required.length > 0 && required.every((policy) => checked.has(policy.key))
  const toggle = (key: PolicyKey) => setChecked((current) => {
    const next = new Set(current)
    if (next.has(key)) next.delete(key); else next.add(key)
    return next
  })

  const submit = async (publish?: boolean) => {
    if (!allChecked || isSaving || invalid || Boolean(ranking) !== (publish !== undefined)) return
    setIsSaving(true); setError(null)
    let activated = false
    try {
      if (isNewRegistration) onSignupSaving(viewer)
      await agreeToRequiredPolicies(required.map((policy) => policy.key))
      activated = true
      if (!isNewRegistration) { onComplete(); return }
      const choice = ranking && publish !== undefined ? { enabled: publish, version: ranking.version } : undefined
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
    } finally { setIsSaving(false) }
  }

  if (incomplete) return <div className="consent-backdrop">
    <section className="consent-modal" role="alertdialog" aria-modal="true" aria-labelledby="signup-result">
      <p id="signup-result">{copy.signupCheck}</p>
      <button type="button" className="consent-submit" onClick={() => window.location.reload()}>{t('account.confirm')}</button>
    </section>
  </div>

  return <div className="consent-backdrop">
    <section className="consent-modal" role="dialog" aria-modal="true" aria-labelledby="consent-title">
      <p className="consent-eyebrow">{isNewRegistration ? t('consent.signupStep') : t('consent.update')}</p>
      <h1 id="consent-title">{isNewRegistration ? t('consent.signupTitle') : t('consent.updateTitle')}</h1>
      <p className="consent-description">{t('consent.description')}</p>
      {isNewRegistration && <div className="signup-nickname">
        <label htmlFor="signup-nickname">{t('account.nickname')}</label>
        <input id="signup-nickname" value={nickname} autoComplete="nickname" minLength={2} maxLength={30}
          aria-describedby="signup-name-note" aria-invalid={invalid} disabled={isSaving}
          onChange={event => setNickname(event.target.value)} />
        <p id="signup-name-note" className="consent-ranking-note">
          {t('consent.rankingNote')}{' '}
          <a href={localizedPublicPath(RANKING_POLICY_PATH, locale)!} target="_blank" rel="noopener noreferrer">{copy.policy} ↗</a>
        </p>
        {invalid ? <p role="alert" className="consent-error">{t('account.nicknameInvalid')}</p>
          : ranking && publicName !== nickname.trim() && <p className="signup-fallback" role="status">
            {copy.nickname} <bdi>{publicName === '사용자' ? copy.fallback : publicName}</bdi>
          </p>}
      </div>}
      {locale !== 'ko' && locale !== 'en' && <p className="consent-description" lang={locale}>{t('consent.koreanOriginal')}</p>}
      <label className="consent-all"><input type="checkbox" checked={allChecked} disabled={isSaving} onChange={() => setChecked(allChecked ? new Set() : new Set(required.map((policy) => policy.key)))} /><strong>{t('consent.all')}</strong></label>
      <div className="consent-list">
        {required.map((policy) => <PolicyDisclosure key={`${policy.id}-${policy.version}-${policy.contentPath}`} title={t('consent.item', { title: policyTitle(locale, policy.key, policy.title) })} meta={`v${policy.version} · ${policy.effectiveAt}`} contentPath={policy.contentPath} version={policy.version} selection={<label className="policy-consent-selection"><input type="checkbox" aria-label={t('consent.agreeItem', { title: policyTitle(locale, policy.key, policy.title) })} checked={checked.has(policy.key)} disabled={isSaving} onChange={() => toggle(policy.key)} /></label>} />)}
      </div>
      <p className="consent-age-note">{t('consent.ageNote')}</p>
      {error && <p className="consent-error" role="alert">{error}</p>}
      {ranking ? <div className="signup-actions" role="group" aria-labelledby="ranking-choice">
        <p id="ranking-choice">{copy.optional} · v{ranking.version}</p>
        <button type="button" className="consent-submit" disabled={!allChecked || invalid || isSaving}
          onClick={() => void submit(true)}>{copy.joinSignup}</button>
        <button type="button" className="consent-private" disabled={!allChecked || invalid || isSaving}
          onClick={() => void submit(false)}>{copy.privateSignup}</button>
        {isSaving && <span role="status">{t('common.saving')}</span>}
      </div> : <button type="button" className="consent-submit" disabled={!allChecked || invalid || isSaving}
        onClick={() => void submit()}>{isSaving ? t('common.saving') : t('consent.submit')}</button>}
      <button type="button" className="consent-logout" disabled={isSaving} onClick={onLogout}>{t('consent.logout')}</button>
    </section>
  </div>
}
