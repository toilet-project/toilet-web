'use client'
import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { getRankingConsent, RankingConsentChangedError, setRankingConsent, type RankingConsent, type RankingViewer } from '../api/rankingConsent'
import { useLocale, useMessages } from '../i18n/context'
import { rankingConsentText } from '../i18n/rankingConsent'
import { RankingDisclosure } from './RankingVisibility'
import { useHomeDialog } from './useHomeDialog'
import styles from './HomeRankingConsent.module.css'

export function HomeRankingConsent({ viewer }: { viewer: RankingViewer }) {
  const copy = rankingConsentText(useLocale())
  const [open, setOpen] = useState(false)
  const [saved, setSaved] = useState<RankingConsent | null>(null)
  if (saved) return <small role="status" className={styles.status}>{saved.agreed ? copy.visible : copy.hidden}</small>
  return <>
    <button type="button" className={styles.trigger} aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {copy.title} ›
    </button>
    {open && createPortal(<RankingDialog viewer={viewer} onClose={() => setOpen(false)} onSaved={setSaved} />, document.body)}
  </>
}

function RankingDialog({ viewer, onClose, onSaved }: {
  viewer: RankingViewer
  onClose: () => void
  onSaved: (result: RankingConsent) => void
}) {
  const copy = rankingConsentText(useLocale()), t = useMessages()
  const dialog = useHomeDialog()
  const [version, setVersion] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState<'unavailable' | 'failed' | 'changed' | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const abort = new AbortController()
    void getRankingConsent(abort.signal).then(result => {
      if (abort.signal.aborted) return
      if (result.enabled && !result.agreed) setVersion(result.version)
      else onSaved(result)
    }).catch(() => { if (!abort.signal.aborted) setError('unavailable') })
    return () => abort.abort()
  }, [attempt, onSaved])

  async function choose(enabled: boolean) {
    if (!version || saving || error) return
    setSaving(true)
    try { onSaved(await setRankingConsent(enabled, version, viewer)) }
    catch (reason) {
      setSaving(false)
      setError(reason instanceof RankingConsentChangedError ? 'changed' : 'failed')
      setVersion(null)
    }
  }

  return <dialog ref={dialog} className={styles.dialog} aria-label={copy.heading}
    onCancel={event => { event.preventDefault(); if (!saving) onClose() }}
    onClick={event => { if (!saving && event.target === event.currentTarget) onClose() }}>
    <div className={styles.content}>
      <button className={styles.close} type="button" aria-label={t('common.close')} disabled={saving} onClick={onClose}>×</button>
      {error ? <>
        <p role="alert">{copy[error]}</p>
        {error !== 'changed' && <button className={styles.retry} type="button" onClick={() => { setError(null); setAttempt(n => n + 1) }}>{t('common.retry')}</button>}
      </> : version ? <RankingDisclosure displayName={viewer.displayName} version={version} busy={saving}
        onAgree={() => void choose(true)} onDecline={() => void choose(false)} onCancel={onClose} />
        : <p role="status">{t('common.loading')}</p>}
      {saving && <p role="status">{t('common.saving')}</p>}
    </div>
  </dialog>
}
