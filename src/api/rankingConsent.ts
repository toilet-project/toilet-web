import { createApiUrl } from '../config/api'
import { AuthExpiredError } from './auth'

export const RANKING_CONSENT_CHANGED = 'geupddong-ranking-consent-changed'
export const RANKING_POLICY_PATH = '/policies/privacy#ranking'
const policyVersion = '1.0'
const url = createApiUrl('/api/v1/auth/consents/ranking')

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
  if (!response.ok) throw new Error('RANKING_CONSENT_UNAVAILABLE')
  const { enabled, agreed, version, contentPath } = await response.json() as RankingConsent
  if (typeof enabled !== 'boolean' || typeof agreed !== 'boolean' || (agreed && !enabled)
    || version !== policyVersion || contentPath !== RANKING_POLICY_PATH) throw new Error('INVALID_RANKING_CONSENT')
  return { enabled, agreed, version, contentPath }
}

export async function getRankingConsent(signal?: AbortSignal) {
  const timeout = AbortSignal.timeout(10_000)
  return readConsent(await fetch(url, {
    credentials: 'include', cache: 'no-store', signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  }))
}

export async function setRankingConsent(enabled: boolean, version: string) {
  if (version !== policyVersion) throw new Error('INVALID_RANKING_VERSION')
  const updated = await readConsent(await fetch(url, {
    method: 'PUT', credentials: 'include', cache: 'no-store', signal: AbortSignal.timeout(15_000),
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled, version }),
  }))
  if (updated.enabled !== enabled || updated.agreed !== enabled) throw new Error('RANKING_CONSENT_NOT_SAVED')
  window.dispatchEvent(new Event(RANKING_CONSENT_CHANGED))
  return updated
}
