import { useEffect, useEffectEvent, useLayoutEffect, useRef, type KeyboardEvent } from 'react'
import { useLocale, useMessages } from '../i18n/context'
import { mapSystemNotice } from '../i18n/mapLabels'
import { trackEvent } from '../lib/analytics'
import type { PlaceSearchResult } from '../lib/placeSearchTypes'
import type { usePlaceSearch } from '../lib/usePlaceSearch'

// The server-rendered header accepts input before the JS bundle arrives. Store
// only the intent on this node, never a copy of the query or an early redirect.
const captureEarlyEnter = `(() => {
  const field = document.currentScript.parentElement
  if (field.getAttribute('role') !== 'search') return
  const controller = new AbortController()
  const options = { signal: controller.signal }
  let enter = false
  field.addEventListener('input', () => enter = false, options)
  field.addEventListener('blur', () => enter = false, { ...options, capture: true })
  field.addEventListener('keydown', event => {
    if (event.key === 'Escape') enter = false
    if (event.key !== 'Enter' || event.isComposing || event.keyCode === 229) return
    event.preventDefault()
    enter = true
  }, options)
  field.takeEarlyEnter = () => { controller.abort(); return enter }
})()`

type Props = {
  id: string
  className?: string
  placeholder: string
  search: ReturnType<typeof usePlaceSearch>
  ready?: boolean
  disabled?: boolean
  onPick: (place: PlaceSearchResult) => void
}

export function PlaceSearchField({ id, className = '', placeholder, search, ready = true, disabled = false, onPick }: Props) {
  const locale = useLocale(), t = useMessages()
  const input = useRef<HTMLInputElement>(null)
  const pending = useRef<{ keyword: string; locale: string } | null>(null)
  const {
    placeSearchKeyword: keyword, placeSearchResults: results, placeSearchMessage: message,
    isPlaceSearching: loading, activePlaceSearchIndex: active, isPlaceSearchResultsOpen: open,
    handlePlaceSearchChange, handlePlaceSearchFocus, setIsPlaceSearchFocused,
    setActivePlaceSearchIndex, selectPlaceSearch,
  } = search
  const visible = open && Boolean(loading || message || results.length)
  const listId = id + '-results'

  // Adopt a focused field before React's first controlled update can erase it.
  const restoreInput = useEffectEvent(() => {
    const field = input.current
    if (!field || id !== 'region-site-search') return
    const container = field.parentElement as HTMLElement & { takeEarlyEnter?: () => boolean }
    const enter = container.takeEarlyEnter?.()
    delete container.takeEarlyEnter
    if (disabled) return
    const value = field.value
    if (value !== keyword) handlePlaceSearchChange(value)
    if (document.activeElement !== field) return
    setIsPlaceSearchFocused(true)
    if (enter && value.trim().length >= 2) pending.current = { keyword: value, locale }
  })
  useLayoutEffect(() => { restoreInput() }, [])

  function pick(index: number) {
    pending.current = null
    const place = results[index]
    if (!place || !open || loading || message || !ready || disabled) return
    trackEvent('search_result_select', { rank_bucket: index === 0 ? 'first' : index <= 2 ? 'top3' : 'other' })
    selectPlaceSearch(place)
    input.current?.blur()
    onPick(place)
  }

  // Enter may arrive before the debounce, provider response or map SDK.
  // Only the current input can consume that intent, once, with an actual result.
  const pickWhenReady = useEffectEvent(() => pick(Math.max(0, active)))
  useEffect(() => {
    const intent = pending.current
    if (!intent) return
    if (input.current && input.current.value !== keyword) return
    if (!open || disabled || message || keyword !== intent.keyword || locale !== intent.locale) {
      pending.current = null
    } else if (ready && !loading && results.length) pickWhenReady()
  }, [keyword, locale, open, ready, disabled, loading, message, results])

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
    if (event.key === 'Enter') {
      event.preventDefault()
      if (!open || disabled || message || event.currentTarget.value !== keyword) return
      if (ready && !loading && results.length) pick(Math.max(0, active))
      else pending.current = { keyword, locale }
    } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && results.length) {
      event.preventDefault()
      pending.current = null
      const index = Math.max(0, Math.min(results.length - 1, active + (event.key === 'ArrowDown' ? 1 : -1)))
      setActivePlaceSearchIndex(index)
      document.getElementById(listId + '-' + index)?.scrollIntoView({ block: 'nearest' })
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.currentTarget.blur()
    }
  }

  return <div className={('place-search ' + className).trim()} role="search">
    {id === 'region-site-search' && <script dangerouslySetInnerHTML={{ __html: captureEarlyEnter }} />}
    <label className="sr-only" htmlFor={id}>{t('map.search')}</label>
    <input ref={input} id={id} disabled={disabled} type="search" className="place-search-input"
      placeholder={placeholder} value={keyword} autoComplete="off" enterKeyHint="search" maxLength={100}
      role="combobox" aria-autocomplete="list" aria-expanded={visible}
      aria-controls={visible ? listId : undefined}
      aria-activedescendant={visible && results[active] ? listId + '-' + active : undefined}
      onChange={event => {
        pending.current = null
        setIsPlaceSearchFocused(true)
        handlePlaceSearchChange(event.target.value)
      }}
      onKeyDown={handleKeyDown} onFocus={handlePlaceSearchFocus}
      onBlur={() => { pending.current = null; setIsPlaceSearchFocused(false) }}
    />
    {visible && <div id={listId} className="place-search-results" role="listbox" aria-label={t('map.results')}>
      {loading && <p className="place-search-status">{t('map.searching')}</p>}
      {!loading && message && <p className="place-search-status">{mapSystemNotice(message, locale)}</p>}
      {!loading && results.map((place, index) => <button
        id={listId + '-' + index} key={place.id} type="button" disabled={!ready || disabled}
        role="option" tabIndex={-1} aria-selected={active === index} className={active === index ? 'is-active' : ''}
        onMouseDown={event => event.preventDefault()} onClick={() => pick(index)}
      ><strong>{place.name}</strong><span className="place-search-result-detail"><small>{place.category || t('map.place')}</small><span>{place.address || t('map.noAddress')}</span></span></button>)}
    </div>}
  </div>
}
