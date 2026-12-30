import type { AuthProfile } from '../api/auth'

// Keep only a dismissal flag in this tab. Never persist a name, user ID or consent.
const key = 'geupddong.ranking-prompt-dismissed.v1'
let dismissed = false

export function canPromptForRanking(profile: AuthProfile | null | undefined): profile is AuthProfile & { rankingConsentPending: true } {
  return profile?.status === 'ACTIVE' && !profile.consentRequired && profile.rankingConsentPending === true
}

export function rankingPromptDismissed() {
  try { return dismissed || window.sessionStorage.getItem(key) === '1' }
  catch { return dismissed }
}

export function dismissRankingPrompt() {
  dismissed = true
  try { window.sessionStorage.setItem(key, '1') } catch { /* In-memory fallback. */ }
}

export function resetRankingPrompt() {
  dismissed = false
  try { window.sessionStorage.removeItem(key) } catch { /* In-memory fallback. */ }
}
