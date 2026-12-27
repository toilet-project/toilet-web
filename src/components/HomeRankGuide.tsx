'use client'

import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useLocale, useMessages } from '../i18n/context'
import { growthText } from '../i18n/growthText'
import { homeCards } from '../i18n/homeCards'
import { localizedPublicPath } from '../i18n/routes'
import { growthRanks } from '../lib/growth'
import { RankIcon } from './growth/RankIcon'
import styles from './HomeRankGuide.module.css'

export function HomeRankGuide() {
  const copy = homeCards[useLocale()]
  const [open, setOpen] = useState(false)
  return <>
    <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
      {copy.guide} <span aria-hidden="true">›</span>
    </button>
    {open && createPortal(<GuideDialog dismiss={() => setOpen(false)} />, document.body)}
  </>
}

function GuideDialog({ dismiss }: { dismiss: () => void }) {
  const locale = useLocale(), t = useMessages(), copy = homeCards[locale]
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const node = dialog.current!
    const before = document.body.style.overflow
    node.showModal()
    document.body.style.overflow = 'hidden'
    return () => { node.close(); document.body.style.overflow = before }
  }, [])
  return <dialog ref={dialog} className={styles.guide} aria-labelledby="home-guide-title"
    onCancel={event => { event.preventDefault(); dismiss() }}
    onClick={event => { if (event.target === event.currentTarget) dismiss() }}>
    <div>
      <header>
        <h2 id="home-guide-title">{copy.guide}</h2>
        <button type="button" aria-label={t('common.close')} onClick={dismiss}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18" /></svg>
        </button>
      </header>
      <ul>{growthRanks.map((tier, index) => <li key={tier.key}>
        <RankIcon rank={tier.key} size={32} decorative />
        <span>{growthText(locale).ranks[index]}</span>
        <b style={{ backgroundColor: tier.soft }}>Lv.{tier.min}{tier.max ? '–' + tier.max : '+'}</b>
      </li>)}</ul>
      <a href={localizedPublicPath('/growth/ranks', locale)!}>{copy.guideDetail} <span aria-hidden="true">→</span></a>
    </div>
  </dialog>
}
