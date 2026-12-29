import { useCallback, useEffect, useRef, useState } from 'react'
import type { Locale } from '../i18n/locale'
import { resultCountBucket, trackEvent } from './analytics'
import { searchPlaces } from './placeSearch'
import { createPlaceSearchRequest } from './placeSearchRequest'
import type { PlaceSearchResult } from './placeSearchTypes'

export function usePlaceSearch(locale: Locale, initialQuery: string, selection: string | { includeAddresses: boolean } = '') {
  const selectedName = typeof selection === 'string' ? selection : ''
  const includeAddresses = typeof selection !== 'string' && selection.includeAddresses
  const [placeSearchKeyword, setPlaceSearchKeyword] = useState(initialQuery || selectedName)
  const [placeSearchResults, setPlaceSearchResults] = useState<PlaceSearchResult[]>([])
  const [placeSearchMessage, setPlaceSearchMessage] = useState<string | null>(null)
  const [isPlaceSearching, setIsPlaceSearching] = useState(false)
  const [activePlaceSearchIndex, setActivePlaceSearchIndex] = useState(-1)
  const [isPlaceSearchFocused, setFocused] = useState(Boolean(initialQuery))
  const requests = useRef(createPlaceSearchRequest())
  const submittedQuery = useRef(initialQuery)

  const clearResults = useCallback(() => {
    requests.current.cancel()
    setPlaceSearchResults([])
    setPlaceSearchMessage(null)
    setIsPlaceSearching(false)
    setActivePlaceSearchIndex(-1)
  }, [])
  const setIsPlaceSearchFocused = useCallback((focused: boolean) => {
    if (!focused) clearResults()
    setFocused(focused)
  }, [clearResults])
  const handlePlaceSearchChange = useCallback((keyword: string) => {
    submittedQuery.current = ''
    clearResults()
    setPlaceSearchKeyword(keyword)
  }, [clearResults])
  const handlePlaceSearchFocus = useCallback(() => {
    // A home search already has an open results list before the field gets focus.
    if (!isPlaceSearchFocused) handlePlaceSearchChange('')
    setFocused(true)
  }, [handlePlaceSearchChange, isPlaceSearchFocused])
  const selectPlaceSearch = useCallback((place: PlaceSearchResult) => {
    handlePlaceSearchChange(place.name)
    setFocused(false)
  }, [handlePlaceSearchChange])

  useEffect(() => {
    // A locale change must discard results from the previous search provider.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    clearResults()
    const keyword = placeSearchKeyword.trim()
    if (!isPlaceSearchFocused || keyword.length < 2) return
    const gate = requests.current
    const request = gate.begin()
    // A submitted home search needs no typing delay. Keep it cancellable if
    // the effect is replayed or the user edits the field before it runs.
    const delay = submittedQuery.current === keyword ? 0 : 300
    const timer = window.setTimeout(async () => {
      if (!request.isCurrent()) return
      submittedQuery.current = ''
      setIsPlaceSearching(true)
      try {
        const places = await searchPlaces(keyword, locale, request.signal, includeAddresses)
        if (!request.isCurrent()) return
        setPlaceSearchResults(places)
        setActivePlaceSearchIndex(places.length ? 0 : -1)
        setPlaceSearchMessage(places.length === 0 ? '검색 결과가 없습니다.' : null)
        trackEvent('toilet_search', {
          query_kind: /\d|로|길/.test(keyword) ? 'address' : 'place',
          success: true, result_count_bucket: resultCountBucket(places.length),
        })
      } catch {
        if (!request.isCurrent()) return
        setPlaceSearchMessage('장소를 검색하지 못했습니다. 잠시 후 다시 시도해 주세요.')
        trackEvent('toilet_search', { query_kind: 'unknown', success: false, result_count_bucket: '0' })
      } finally {
        if (request.isCurrent()) setIsPlaceSearching(false)
      }
    }, delay)
    return () => { window.clearTimeout(timer); gate.cancel() }
  }, [placeSearchKeyword, locale, isPlaceSearchFocused, clearResults, includeAddresses])

  return {
    placeSearchKeyword, placeSearchResults, placeSearchMessage, isPlaceSearching,
    activePlaceSearchIndex, setActivePlaceSearchIndex, setIsPlaceSearchFocused,
    handlePlaceSearchChange, handlePlaceSearchFocus, selectPlaceSearch,
    isPlaceSearchResultsOpen: isPlaceSearchFocused && placeSearchKeyword.trim().length >= 2,
  }
}
