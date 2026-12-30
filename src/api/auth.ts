import { createApiUrl } from '../config/api'
import { maskEmail } from '../lib/emailPrivacy'
import { loginReturnCookie, socialLoginPath } from '../lib/oauthReturn'
import type { Locale } from '../i18n/locale'
import { lifecycleErrorMessage, recoveryReceipt, withdrawalReceipt } from '../lib/accountLifecycle'
import { fetchSessionRead } from './session'
import { decodePhoto, type PhotoState } from '../lib/profilePhoto'
import { saveLanguageLoginReturn } from '../i18n/loginReturn'
import { ENGLISH_UI_ENABLED } from '../i18n/feature'
import { likedListView } from '../lib/likedListView'
import { clearGrowth } from '../lib/memberGrowth'
import { browserSession } from '../lib/browserSession'
import { resetRankingPrompt } from '../lib/rankingPrompt'

export type AuthProfile = {
  userId: string
  displayName: string | null
  email: string | null
  status: 'PENDING_CONSENT' | 'ACTIVE' | 'SUSPENDED' | 'WITHDRAWN'
  roles: string[]
  consentRequired: boolean
  rankingConsentPending?: boolean
  profilePhoto?: PhotoState | null
}

export type PolicyKey = 'SERVICE_TERMS' | 'PRIVACY_COLLECTION' | 'AGE_14_PLUS' | 'PRIVACY_POLICY' | 'LOCATION_NOTICE' | 'RANKING_PUBLICATION'

export type PolicyDocument = {
  id: number
  key: PolicyKey
  version: string
  title: string
  required: boolean
  effectiveAt: string
  contentPath: string
}

export type PolicyAgreement = {
  key: PolicyKey
  version: string
  title: string
  contentPath: string
  agreedAt: string
}

export type PolicyConsentStatus = {
  consentRequired: boolean
  missingPolicies: PolicyDocument[]
  agreedPolicies: PolicyAgreement[]
}

async function readProfile(): Promise<AuthProfile | null> {
  const response = await fetchSessionRead(createApiUrl('/api/v1/auth/me'))

  if (response.status === 401) return null
  if (!response.ok) throw new Error('로그인 상태를 확인하지 못했습니다.')
  const profile = await response.json() as AuthProfile & { profilePhoto?: unknown }
  return { ...profile, email: maskEmail(profile.email), profilePhoto: profile.profilePhoto == null ? profile.profilePhoto : decodePhoto(profile.profilePhoto) }
}

// Keep the signup UI mounted until nickname and optional ranking choices finish.
// Publishing the new session here would resume OAuth navigation too early.
export async function activatedSignupProfile(userId: string) {
  const profile = await readProfile()
  if (!profile || profile.userId !== userId || profile.status !== 'ACTIVE' || profile.consentRequired) {
    throw new Error('SIGNUP_SESSION_CHANGED')
  }
  return profile
}

// Explicit checks (reviews and signup) always verify the cookie with the API.
export async function getCurrentUser(fresh = true) {
  const previous = browserSession.profile()
  const profile = await browserSession.read(readProfile, fresh)
  if (profile !== browserSession.profile()) throw new DOMException('Session changed', 'AbortError')
  if (previous !== profile) {
    if (!profile || previous?.userId !== profile.userId) clearGrowth()
    if (profile?.status === 'ACTIVE' && !profile.consentRequired) likedListView.identify(profile.userId)
    else likedListView.clear()
  }
  return profile
}

export function clearSession() {
  browserSession.set(null)
  resetRankingPrompt()
  likedListView.clear()
  clearGrowth()
}

function signedOut() {
  clearSession()
  if (typeof BroadcastChannel !== 'undefined') {
    const channel = new BroadcastChannel('geupddong-session')
    channel.postMessage('signed-out')
    channel.close()
  }
}

export function updateProfile(next: AuthProfile) {
  const current = browserSession.profile()
  if (current?.userId === next.userId) browserSession.set({
    ...current, displayName: next.displayName, profilePhoto: next.profilePhoto,
  }, false)
}

export function startSocialLogin(provider: 'google' | 'kakao', returnHome?: Locale) {
  resetRankingPrompt()
  // OAuth returns to the root before any page JavaScript can run. Clear old
  // intent on map logins too, including after a cancelled provider visit.
  try { document.cookie = loginReturnCookie(returnHome, window.location.protocol === 'https:') } catch { /* Optional routing hint. */ }
  if (ENGLISH_UI_ENABLED) {
    try { saveLanguageLoginReturn(window.sessionStorage, window.location.pathname) } catch { /* Login is still available. */ }
  }
  window.location.assign(createApiUrl(socialLoginPath(provider, window.location.origin)))
}

export async function logout() {
  const response = await fetch(createApiUrl('/api/v1/auth/logout'), {
    method: 'POST', credentials: 'include',
  })
  if (!response.ok) throw new Error('로그아웃하지 못했습니다. 잠시 후 다시 시도해 주세요.')
  signedOut()
}

export class AuthExpiredError extends Error {}

export async function updateNickname(displayName: string): Promise<{ displayName: string }> {
  const response = await fetch(createApiUrl('/api/v1/auth/me/profile'), {
    method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ displayName: displayName.trim() }),
  })
  if (response.status === 401) throw new AuthExpiredError('로그인이 만료되었어요. 다시 로그인해 주세요.')
  if (response.status === 400) throw new Error('닉네임은 공백만 제외한 2~30자로 입력해 주세요. 제어 문자는 사용할 수 없어요.')
  if (!response.ok) throw new Error('닉네임을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.')
  return response.json() as Promise<{ displayName: string }>
}

export async function fetchPolicies(): Promise<PolicyDocument[]> {
  const response = await fetch(createApiUrl('/api/v1/policies'))
  if (!response.ok) throw new Error('약관 정보를 불러오지 못했습니다.')
  return response.json() as Promise<PolicyDocument[]>
}

export async function agreeToRequiredPolicies(policyKeys: PolicyKey[]) {
  const response = await fetch(createApiUrl('/api/v1/auth/consents'), {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ policyKeys }),
  })
  if (!response.ok) throw new Error('약관 동의를 저장하지 못했습니다.')
}

export async function fetchPolicyConsentStatus(): Promise<PolicyConsentStatus> {
  const response = await fetch(createApiUrl('/api/v1/auth/consents/status'), { credentials: 'include' })
  if (!response.ok) throw new Error('약관 동의 내역을 불러오지 못했습니다.')
  return response.json() as Promise<PolicyConsentStatus>
}

export type WithdrawalOptions = { enabled: boolean; consentVersion: string; purgeAfter: string }
export async function fetchWithdrawalOptions(): Promise<WithdrawalOptions> {
  const response = await fetch(createApiUrl('/api/v1/auth/withdrawal-options'), { credentials: 'include', cache: 'no-store' })
  if (!response.ok) throw new Error(lifecycleErrorMessage(response.status, '탈퇴 안내를 불러오지 못했습니다. 다시 시도해 주세요.'))
  return response.json() as Promise<WithdrawalOptions>
}

export async function withdrawAccount(retainForRecovery: boolean, consentVersion?: string) {
  const response = await fetch(createApiUrl('/api/v1/auth/me'), {
    method: 'DELETE', credentials: 'include', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ retainForRecovery, consentVersion }),
  })
  const receipt: unknown = response.status === 200 ? await response.json() : undefined
  const result = withdrawalReceipt(response.status, retainForRecovery, receipt)
  signedOut()
  return result
}

export type RecoveryStatus = { purgeAfter: string; displayName: string | null }
export async function fetchRecoveryStatus(): Promise<RecoveryStatus> {
  const response = await fetch(createApiUrl('/api/v1/auth/recovery'), { credentials: 'include', cache: 'no-store' })
  if (!response.ok) throw new Error(lifecycleErrorMessage(response.status, '복구 정보를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.'))
  return response.json() as Promise<RecoveryStatus>
}
export async function decideRecovery(action: 'RESTORE' | 'ERASE') {
  const response = await fetch(createApiUrl('/api/v1/auth/recovery'), {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }),
  })
  return recoveryReceipt(response.status, action)
}
export async function cancelRecovery() {
  const response = await fetch(createApiUrl('/api/v1/auth/recovery'), { method: 'DELETE', credentials: 'include' })
  if (!response.ok) throw new Error('확인을 종료하지 못했어요. 다시 시도해 주세요.')
}
