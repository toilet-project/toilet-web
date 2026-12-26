/** Accept a single place name from either a legacy home link or the map search form. */
export function mapSearchQuery(params: URLSearchParams): string {
  const values = params.getAll('q')
  const query = values.length === 1 ? values[0].trim() : ''
  return query.length >= 2 && query.length <= 100 && !/\p{Cc}/u.test(query) ? query : ''
}
