import { searchCloudflarePlaces } from '../api/placeSearch'
import type { Locale } from '../i18n/locale'
import { placeSearchProvider } from './placeSearchProvider'
import type { PlaceSearchResult } from './placeSearchTypes'

export async function searchPlaces(keyword: string, locale: Locale, signal?: AbortSignal, includeAddresses = false): Promise<PlaceSearchResult[]> {
  if (placeSearchProvider(locale) === 'cloudflare') return searchCloudflarePlaces(keyword, locale, signal)
  const { searchKakaoPlaces } = await import('./kakaoMap')
  signal?.throwIfAborted()
  return searchKakaoPlaces(keyword, signal, includeAddresses)
}
