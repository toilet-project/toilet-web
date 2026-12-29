'use client'

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import styles from './AccountSelect.module.css'

type Props = {
  id: string
  label: string
  options: { value: string; label: string }[]
  value: string
  onChange: (value: string) => void
  prefix?: string
}

// The account panels scroll independently. Keep the popup outside their clipping bounds.
export function AccountSelect({ id, label, value, options, onChange, prefix }: Props) {
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const listId = useId()
  const [active, setActive] = useState<number | null>(null)
  const search = useRef({ query: '', at: 0 })
  const selected = options.findIndex(item => item.value === value)
  const open = active !== null && options.length > 0
  const index = Math.min(active ?? Math.max(selected, 0), options.length - 1)

  useLayoutEffect(() => {
    const control = trigger.current, menu = list.current
    if (!open || !control || !menu) return
    const position = () => {
      const rect = control.getBoundingClientRect()
      const gap = 6, edge = 10
      const below = window.innerHeight - rect.bottom - gap - edge
      const above = rect.top - gap - edge
      const flip = below < Math.min(260, menu.scrollHeight) && above > below
      const width = Math.min(window.innerWidth - edge * 2, Math.max(192, rect.width))
      menu.style.width = width + 'px'
      menu.style.left = Math.max(edge, Math.min(rect.left, window.innerWidth - width - edge)) + 'px'
      menu.style.maxHeight = Math.min(320, flip ? above : below) + 'px'
      menu.style.top = flip ? 'auto' : rect.bottom + gap + 'px'
      menu.style.bottom = flip ? window.innerHeight - rect.top + gap + 'px' : 'auto'
    }
    position()
    // Mobile focus may deliver a pending scroll event after the menu opens.
    // Dismiss only when scrolling actually moves the anchor.
    const anchor = control.getBoundingClientRect()
    const onScroll = (event: Event) => {
      if (event.target instanceof Node && menu.contains(event.target)) return
      const rect = control.getBoundingClientRect()
      if (Math.abs(rect.top - anchor.top) > 1 || Math.abs(rect.left - anchor.left) > 1) setActive(null)
    }
    const dismiss = (event: Event) => {
      if (event.target instanceof Node && (menu.contains(event.target) || control.contains(event.target))) return
      setActive(null)
    }
    window.addEventListener('resize', position)
    document.addEventListener('pointerdown', dismiss, true)
    document.addEventListener('focusin', dismiss, true)
    document.addEventListener('scroll', onScroll, true)
    return () => {
      window.removeEventListener('resize', position)
      document.removeEventListener('pointerdown', dismiss, true)
      document.removeEventListener('focusin', dismiss, true)
      document.removeEventListener('scroll', onScroll, true)
    }
  }, [open])

  useLayoutEffect(() => {
    const menu = list.current
    const row = menu?.children[index] as HTMLElement | undefined
    if (!menu || !row) return
    if (row.offsetTop < menu.scrollTop) menu.scrollTop = row.offsetTop
    else if (row.offsetTop + row.offsetHeight > menu.scrollTop + menu.clientHeight)
      menu.scrollTop = row.offsetTop + row.offsetHeight - menu.clientHeight
  }, [open, index])

  function choose(next: string) {
    setActive(null)
    trigger.current?.focus({ preventScroll: true })
    if (next !== value) onChange(next)
  }

  function handleKey(event: KeyboardEvent<HTMLButtonElement>) {
    if (event.nativeEvent.isComposing || event.ctrlKey || event.metaKey || event.altKey) return
    switch (event.key) {
      case 'Escape':
        if (!open) return
        event.stopPropagation()
        setActive(null)
        break
      case 'Tab': setActive(null); return
      case 'Enter': case ' ':
        if (open) choose(options[index].value)
        else setActive(index)
        break
      case 'ArrowDown': setActive(open ? Math.min(index + 1, options.length - 1) : index); break
      case 'ArrowUp': setActive(open ? Math.max(0, index - 1) : index); break
      case 'Home': setActive(0); break
      case 'End': setActive(options.length - 1); break
      default: {
        if (event.key.length !== 1) return
        const now = Date.now()
        const query = (now - search.current.at < 650 ? search.current.query : '') + event.key.toLowerCase()
        search.current = { query, at: now }
        const match = options.findIndex(item => item.label.toLowerCase().startsWith(query))
        if (match !== -1) setActive(match)
      }
    }
    event.preventDefault()
  }

  return <>
    <button ref={trigger} type="button" id={id} className={styles.trigger} disabled={!options.length}
      role="combobox" aria-label={label} aria-haspopup="listbox" aria-expanded={open}
      aria-controls={open ? listId : undefined} aria-activedescendant={open ? listId + '-' + index : undefined}
      onClick={() => setActive(open ? null : index)} onKeyDown={handleKey}>
      {prefix && <span className={styles.prefix}>{prefix}</span>}
      <span className={styles.value}>{options[selected]?.label}</span>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m5 8 5 5 5-5" /></svg>
    </button>
    {open && createPortal(<div ref={list} id={listId} className={styles.list} role="listbox" aria-label={label}
      onMouseDown={event => event.preventDefault()}>
      {options.map((option, i) => <div key={option.value} id={listId + '-' + i} role="option"
        aria-selected={i === selected} data-active={i === index} onClick={() => choose(option.value)}>
        {option.label}
        {i === selected && <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-8" /></svg>}
      </div>)}
    </div>, document.body)}
  </>
}
