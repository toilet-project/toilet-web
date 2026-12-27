import { useState } from 'react'
import type { AuthProfile } from '../api/auth'
import { createApiUrl } from '../config/api'
import { useMessages } from '../i18n/context'
import { ownPhotoDisplay, PROFILE_PHOTO_ENABLED } from '../lib/profilePhoto'

// Also used by the short-lived map shell. No menus, account requests or polling here.
export function HeaderBell({ unread }: { unread: number }) {
  return <>
    <svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-2.5 7-2.5 9h17C20.5 15 18 15 18 8ZM10 21h4" /></svg>
    {unread > 0 && <span className="header-notifications-dot" />}
  </>
}

export function HeaderProfile({ profile }: { profile: AuthProfile }) {
  const t = useMessages()
  const { path } = ownPhotoDisplay(profile.profilePhoto)
  const [failed, setFailed] = useState<string | null>(null)
  return <>
    <span className="profile-menu-avatar" aria-hidden="true">
      {(profile.displayName || 'G').slice(0, 1).toUpperCase()}
      {PROFILE_PHOTO_ENABLED && path && path !== failed &&
        <img key={path} alt="" width="32" height="32" src={createApiUrl(path)} decoding="sync" fetchPriority="high" onError={() => setFailed(path)} />}
    </span>
    <span className="profile-menu-name">{profile.displayName || t('account.defaultName')}</span>
    <svg className="profile-menu-chevron" viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d="m5 7 5 5 5-5" /></svg>
  </>
}
