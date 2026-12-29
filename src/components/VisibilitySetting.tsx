'use client'
import { useId, type ReactNode } from 'react'
import styles from './VisibilitySetting.module.css'

type Props = {
  title: string
  help: string
  checked?: boolean
  onToggle: () => void
  disabled?: boolean
  busy?: boolean
  error?: string
  switchClassName?: string
  children?: ReactNode
}

export function VisibilitySetting({ title, help, checked, onToggle, disabled, busy, error, switchClassName, children }: Props) {
  const helpId = useId()
  return <section className={styles.setting} aria-label={title} aria-busy={busy}>
    <div className={styles.copy}>
      <strong>{title}</strong>
      <small id={helpId} role="status">{help}</small>
    </div>
    <button type="button" data-visibility-switch="" className={[styles.switch, switchClassName].filter(Boolean).join(' ')}
      role={checked === undefined ? undefined : 'switch'} aria-checked={checked} aria-label={title} aria-describedby={helpId}
      disabled={checked === undefined || disabled || busy} onClick={onToggle}>
      <span className={styles.track} aria-hidden="true">{checked === undefined ? '···' : checked ? 'ON' : 'OFF'}</span>
    </button>
    {children && <div className={styles.extra}>{children}</div>}
    {error && <p role="alert" className={styles.error}>{error}</p>}
  </section>
}
