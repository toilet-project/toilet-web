import { activatedSignupProfile, updateNickname, type PolicyDocument } from './auth'
import { getRankingConsent, RANKING_POLICY_PATH, RANKING_POLICY_VERSION, RankingConsentChangedError,
  setRankingConsent, type RankingViewer } from './rankingConsent'

export function signupRankingPolicy(policies: PolicyDocument[]) {
  const matches = policies.filter(policy => policy.key === 'RANKING_PUBLICATION')
  const policy = matches[0]
  return matches.length === 1 && !policy.required && policy.version === RANKING_POLICY_VERSION
    && policy.contentPath === RANKING_POLICY_PATH ? policy : null
}

export function validSignupNickname(name: string) {
  const trimmed = name.trim().normalize('NFC')
  return trimmed.length >= 2 && trimmed.length <= 30 && !/[\p{Cc}\p{Cf}]/u.test(trimmed)
}

// Runs only after the required terms have activated the account. Do not retry
// mutations or share the original social name if a nickname update fails.
export async function finishSignup(viewer: RankingViewer, nickname: string, choice?: { enabled: boolean; version: string }) {
  const profile = await activatedSignupProfile(viewer.userId)
  if (profile.displayName !== viewer.displayName) throw new RankingConsentChangedError()
  const next = nickname.trim().normalize('NFC')
  if (next !== (viewer.displayName ?? '').trim().normalize('NFC')) {
    if (!validSignupNickname(next)) throw new Error('INVALID_SIGNUP_NICKNAME')
    const saved = await updateNickname(next)
    if (saved.displayName !== next) throw new RankingConsentChangedError()
    profile.displayName = saved.displayName
  }
  if (choice) {
    const current = await getRankingConsent()
    // A refusal saved in another tab takes precedence over a stale signup form.
    if (current.version !== choice.version || current.agreed || (choice.enabled && !current.enabled)) {
      throw new RankingConsentChangedError()
    }
    if (current.enabled) await setRankingConsent(choice.enabled, choice.version, profile)
    profile.rankingConsentPending = false
  }
  return profile
}
