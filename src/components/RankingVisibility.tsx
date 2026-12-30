'use client'
import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { AuthExpiredError } from '../api/auth'
import { getRankingConsent, rankingNickname, RankingConsentChangedError, RANKING_POLICY_PATH,
  setRankingConsent, type RankingConsent, type RankingViewer } from '../api/rankingConsent'
import { useLocale, useMessages } from '../i18n/context'
import { rankingConsentText } from '../i18n/rankingConsent'
import { localizedPublicPath } from '../i18n/routes'
import { VisibilitySetting } from './VisibilitySetting'
import { HeaderIcon } from './HeaderIcon'
import styles from './RankingVisibility.module.css'

type DisclosureProps = {
  displayName: string | null
  version: string
  busy: boolean
  onAgree: () => void
  onCancel: () => void
  onDecline?: () => void
}

export function RankingDisclosure({ displayName, version, busy, onAgree, onCancel, onDecline }: DisclosureProps) {
  const locale = useLocale(), t = useMessages(), copy = rankingConsentText(locale)
  const saved = rankingNickname(displayName)
  const nickname = saved === '사용자' ? copy.fallback : saved
  return <section className={styles.disclosure} data-dialog={Boolean(onDecline)} aria-label={copy.heading} aria-busy={busy}>
    <strong>{copy.heading}</strong>
    <p className={styles.name}>{onDecline && <HeaderIcon name="achievements" />}{copy.nickname} <bdi>{nickname}</bdi></p>
    <p>{copy.audience}</p>
    <p>{copy.notice}</p>
    <p>{copy.duration}</p>
    <a href={localizedPublicPath(RANKING_POLICY_PATH, locale)!} target="_blank" rel="noopener noreferrer">{copy.policy} · v{version} ↗</a>
    <div className={styles.actions}>
      <button type="button" onClick={onDecline ?? onCancel} disabled={busy}>{onDecline ? copy.decline : t('common.cancel')}</button>
      <button type="button" className={styles.agree} onClick={onAgree} disabled={busy}>{copy.agree}</button>
    </div>
  </section>
}

export function RankingVisibilityPreference({ viewer, nicknameChanged, onExpired }: {
  viewer: RankingViewer
  nicknameChanged: boolean
  onExpired: () => void
}) {
  const copy = rankingConsentText(useLocale()), t = useMessages()
  const [state, setState] = useState<RankingConsent | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState<'unavailable' | 'failed' | 'changed' | null>(null)
  const [review, setReview] = useState(false)
  const [saving, setSaving] = useState(false)
  const active = useRef(false)
  const expired = useEffectEvent(onExpired)

  useEffect(() => {
    active.current = true
    const abort = new AbortController()
    void getRankingConsent(abort.signal).then(result => {
      if (!abort.signal.aborted) setState(result)
    }).catch(reason => {
      if (abort.signal.aborted) return
      if (reason instanceof AuthExpiredError) expired()
      else setError('unavailable')
    })
    return () => { active.current = false; abort.abort() }
  }, [attempt])

  async function save(enabled: boolean) {
    if (!state || saving || (enabled && (!review || nicknameChanged))) return
    setSaving(true)
    try {
      const result = await setRankingConsent(enabled, state.version, viewer)
      if (active.current) setState(result)
    } catch (reason) {
      if (!active.current) return
      if (reason instanceof AuthExpiredError) onExpired()
      else { setState(null); setError(reason instanceof RankingConsentChangedError ? 'changed' : 'failed') }
    } finally {
      if (active.current) { setReview(false); setSaving(false) }
    }
  }

  const pending = state?.enabled && !state.agreed
  const help = error ? copy[error] : !state ? t('common.loading') : saving ? t('common.saving')
    : pending ? copy.pending : state.agreed ? copy.visible : copy.hidden
  return <VisibilitySetting title={copy.title} help={help} checked={state?.enabled}
    busy={saving || (!state && !error)}
    onToggle={() => state?.enabled ? void save(false) : setReview(true)}>
    {error && error !== 'changed' && <button className={styles.review} type="button" onClick={() => { setError(null); setAttempt(attempt + 1) }}>{t('common.retry')}</button>}
    {pending && !review && <button className={styles.review} type="button" disabled={saving} onClick={() => setReview(true)}>{copy.review}</button>}
    {state && review && (nicknameChanged ? <p role="status" className={styles.unsaved}>{copy.saveFirst}</p>
      : <RankingDisclosure displayName={viewer.displayName} version={state.version} busy={saving}
          onAgree={() => void save(true)} onCancel={() => setReview(false)} />)}
  </VisibilitySetting>
}
