import { HeaderIcon } from './HeaderIcon'

/** Reserve the localized login button's width until the session is known. */
export function HeaderLoginPlaceholder({ label }: { label: string }) {
  return <span className="site-header-login header-login-placeholder" aria-hidden="true">
    <HeaderIcon name="account" /><span>{label}</span>
  </span>
}
