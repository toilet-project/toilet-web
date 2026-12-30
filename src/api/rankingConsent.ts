import { createApiUrl } from '../config/api'
import { isPublicRankingNickname } from '../lib/homeRankings'
import { AuthExpiredError, type AuthProfile } from './auth'
import { fetchSessionRead } from './session'

export const RANKING_CONSENT_CHANGED = 'geupddong-ranking-consent-changed'
let channel: BroadcastChannel | undefined

export function rankingChanges() {
  try {
    if (typeof window !== 'undefined' && window.BroadcastChannel) {
      channel ??= new window.BroadcastChannel(RANKING_CONSENT_CHANGED)
    }
  } catch { /* Restricted tabs still use the local event. */ }
  return channel
}
export const RANKING_POLICY_PATH = '/policies/privacy#ranking'
export const RANKING_POLICY_VERSION = '1.0'
const url = createApiUrl('/api/v1/auth/consents/ranking')

export type RankingViewer = Pick<AuthProfile, 'userId' | 'displayName'>
export class RankingConsentChangedError extends Error {}

export function rankingNickname(displayName: string | null) {
  const name = displayName?.replace(/^ +| +$/g, '') ?? ''
  return isPublicRankingNickname(name) ? name : '사용자'
}

export type RankingConsent = {
  enabled: boolean
  agreed: boolean
  version: string
  contentPath: string
}

// A default-on preference does not authorize publication. Never silently agree
// to a different document than the one described by this version of the UI.
async function readConsent(response: Response): Promise<RankingConsent> {
  if (response.status === 401) throw new AuthExpiredError()
  if (response.status === 409) throw new RankingConsentChangedError()
  if (!response.ok) throw new Error('RANKING_CONSENT_UNAVAILABLE')
  const { enabled, agreed, version, contentPath } = await response.json() as RankingConsent
  if (typeof enabled !== 'boolean' || typeof agreed !== 'boolean' || (agreed && !enabled)
    || version !== RANKING_POLICY_VERSION || contentPath !== RANKING_POLICY_PATH) throw new Error('INVALID_RANKING_CONSENT')
  return { enabled, agreed, version, contentPath }
}

export async function getRankingConsent(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(10_000)
  return readConsent(await fetchSessionRead(url, signal ? AbortSignal.any([signal, timeout]) : timeout))
}

export async function setRankingConsent(enabled: boolean, version: string, viewer: RankingViewer) {
  if (version !== RANKING_POLICY_VERSION) throw new Error('INVALID_RANKING_VERSION')
  if (!viewer?.userId) throw new Error('MISSING_RANKING_VIEWER')
  // A tab can still display the old profile after an account switch elsewhere.
  // Only the authenticated settings endpoint receives these preconditions.
  const expectedUserId = viewer.userId
  const expectedNickname = rankingNickname(viewer.displayName)
  const updated = await readConsent(await fetch(url, {
    method: 'PUT', credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(15_000),
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ enabled, version, expectedUserId, expectedNickname }),
  }))
  if (updated.enabled !== enabled || updated.agreed !== enabled) throw new Error('RANKING_CONSENT_NOT_SAVED')
  window.dispatchEvent(new Event(RANKING_CONSENT_CHANGED))
  // Invalidate other tabs without transferring any profile or consent data.
  try { rankingChanges()?.postMessage(null) } catch { /* Local event dispatched, update was saved. */ }
  return updated
}
