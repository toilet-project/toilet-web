import Link from 'next/link'
import { useEffect, useId, useRef, useState } from 'react'
import { useLocale } from '../i18n/context'
import { homeCards } from '../i18n/homeCards'
import { homePromotion } from '../i18n/homePromotion'
import { growthBadgePath } from '../lib/growthBadgeAssets'
import { useHomeAccountHref } from './useHomeAccountHref'
import styles from './DistrictBadge.module.css'

export function DistrictBadge({ code, label, area }: { code: string; label: string; area: string }) {
  const locale = useLocale(), copy = homeCards[locale]
  const accountHref = useHomeAccountHref()
  const icon = growthBadgePath({ type: 'district', code, tier: null })
  const id = useId()
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const [state, setState] = useState<'closed' | 'preview' | 'pinned'>('closed')
  const open = state !== 'closed'

  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setState('closed')
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      if (root.current?.contains(document.activeElement)) trigger.current?.focus()
      setState('closed')
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  if (!icon) return <span className={styles.label} title={area}>{label}</span>
  return <div className={styles.root} ref={root}
    onPointerEnter={event => { if (event.pointerType === 'mouse' && !open) setState('preview') }}
    onPointerLeave={() => { if (state === 'preview' && !root.current?.contains(document.activeElement)) setState('closed') }}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setState('closed') }}>
    <button type="button" className={styles.trigger} ref={trigger}
      aria-label={`${area} · ${copy.districtBadge}`} aria-expanded={open} aria-controls={open ? id : undefined}
      onClick={() => setState(state === 'pinned' ? 'closed' : 'pinned')}>
      <img src={icon} alt="" width="26" height="26" decoding="async" />
      <span className={styles.label}>{label}</span>
    </button>
    {open && <div className={styles.panel} id={id}>
      <div role="group" aria-label={copy.districtBadge}>
        <div className={styles.heading}>
          <img src={icon} width="48" height="48" alt="" />
          <div><span>{copy.districtBadge}</span><strong>{area}</strong></div>
        </div>
        <p>{copy.badgeHint}</p>
        <Link prefetch={false} href={accountHref('achievements')}>{homePromotion[locale].achievements.action}<span aria-hidden="true">›</span></Link>
      </div>
    </div>}
  </div>
}
