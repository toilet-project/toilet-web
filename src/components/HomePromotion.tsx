'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useLocale } from '../i18n/context'
import { homePromotion } from '../i18n/homePromotion'
import { localizedPublicPath } from '../i18n/routes'
import { mobileAccountHref } from '../lib/accountNavigation'
import { growthIconPath } from '../lib/growth'
import { MOBILE_LAYOUT_QUERY } from '../lib/responsiveLayout'
import styles from './HomePromotion.module.css'

const slides = ['achievements', 'experience'] as const
const artwork = {
  achievements: [
    '/growth/badges/v13/new/standard-bronze/30.svg',
    '/growth/badges/v13/new/standard-silver/26.svg',
    '/growth/badges/v13/new/standard-gold/11.svg',
  ],
  experience: [growthIconPath('green', 80, true), growthIconPath('blue', 80, true), growthIconPath('yellow', 120, true)],
}
const interval = 6000

export function HomePromotion() {
  const locale = useLocale(), copy = homePromotion[locale]
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(true)
  const [mobile, setMobile] = useState(false)
  const [hover, setHover] = useState(false)
  const [focused, setFocused] = useState(false)
  const touch = useRef<{ x: number; y: number } | null>(null)

  useEffect(() => {
    const layout = window.matchMedia(MOBILE_LAYOUT_QUERY)
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)')
    const resize = () => setMobile(layout.matches)
    const autoPlay = () => setPlaying(!motion.matches)
    resize()
    autoPlay()
    layout.addEventListener('change', resize)
    motion.addEventListener('change', autoPlay)
    return () => {
      layout.removeEventListener('change', resize)
      motion.removeEventListener('change', autoPlay)
    }
  }, [])

  const rotating = playing && !hover && !focused
  useEffect(() => {
    if (!rotating) return
    const timer = window.setTimeout(() => setIndex((index + 1) % slides.length), interval)
    return () => window.clearTimeout(timer)
  }, [rotating, index])

  return <section className={styles.promotion} aria-label={copy.label}
    onPointerEnter={event => { if (event.pointerType === 'mouse') setHover(true) }}
    onPointerLeave={() => setHover(false)}
    onFocus={event => setFocused(event.target.matches(':focus-visible'))}
    onBlur={() => setFocused(false)}
    onTouchStart={event => {
      const point = event.touches[0]
      touch.current = event.touches.length === 1 ? { x: point.clientX, y: point.clientY } : null
    }}
    onTouchEnd={event => {
      const start = touch.current
      touch.current = null
      if (!start) return
      const end = event.changedTouches[0]
      const dx = end.clientX - start.x
      if (Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(end.clientY - start.y) * 1.5) {
        setIndex((index + (dx < 0 ? 1 : -1) + slides.length) % slides.length)
      }
    }}>
    {slides.map((key, i) => {
      const item = copy[key]
      const guide = key === 'achievements' ? '/growth/levels#achievements' : '/growth/levels'
      const account = mobile ? mobileAccountHref(localizedPublicPath('/map', locale)!, key)
        : localizedPublicPath('/account?view=' + key, locale)!
      return <div key={key} className={styles.slide} data-feature={key} inert={i !== index} aria-hidden={i !== index}>
        <div className={styles.copy}>
          <h2>{item.title}</h2>
          <p>{item.description}</p>
        </div>
        <div className={styles.actions}>
          <Link prefetch={false} href={account}>{item.action}</Link>
          <Link prefetch={false} href={localizedPublicPath(guide, locale)!}>{item.guide}<span aria-hidden="true">›</span></Link>
        </div>
        <div className={styles.art} aria-hidden="true">
          {artwork[key].map(src => <img key={src} src={src} width="148" height="148" alt="" decoding="async" />)}
        </div>
      </div>
    })}
    <div className={styles.controls}>
      {slides.map((key, i) => <button key={key} type="button" aria-label={copy[key].title}
        aria-pressed={index === i} className={styles.dot} onClick={() => setIndex(i)} />)}
      <button className={styles.play} type="button" onClick={() => setPlaying(value => !value)}
        aria-label={playing ? copy.pause : copy.play}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><path d={playing ? 'M4 3h3v10H4zM9 3h3v10H9z' : 'M4 2v12l10-6z'} /></svg>
      </button>
    </div>
  </section>
}
