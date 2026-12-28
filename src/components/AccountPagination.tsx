import { useLocale } from '../i18n/context'
import { experienceHistoryText } from '../i18n/experienceHistoryText'

type Props = {
  page: number
  onPage: (next: number) => void
  hasNext: boolean
  busy?: boolean
  totalPages?: number
}

// Review cursors only guarantee access to the next page and pages already visited.
export function AccountPagination({ page, onPage, hasNext, busy = false, totalPages }: Props) {
  const t = experienceHistoryText(useLocale())
  if (page === 0 && !hasNext) return null
  const pages = totalPages ?? page + 1 + Number(hasNext)
  const first = Math.max(0, Math.min(page - 2, pages - 5))
  const visible = Array.from({ length: Math.min(pages, 5) }, (_, i) => first + i)
  return <nav className="account-pagination" aria-label={t.page} aria-busy={busy}>
    <button type="button" data-action="previous" aria-label={t.previous} disabled={busy || page === 0}
      onClick={() => onPage(page - 1)}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m12 5-5 5 5 5" /></svg>
    </button>
    {visible.map(value => <button type="button" key={value} aria-label={`${t.page} ${value + 1}`}
      aria-current={value === page ? 'page' : undefined} disabled={busy}
      onClick={() => { if (value !== page) onPage(value) }}>{value + 1}</button>)}
    <button type="button" data-action="next" aria-label={t.next} disabled={busy || !hasNext}
      onClick={() => onPage(page + 1)}>
      <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m8 5 5 5-5 5" /></svg>
    </button>
  </nav>
}
