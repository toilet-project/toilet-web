import type { ToiletDetailResponse } from '../api/toilets'
import type { Locale } from '../i18n/locale'
import { detailOpeningText, koreanOpening, koreanVisitFacts } from '../lib/facilityVisit'
import { SeoulLocationCredit } from './SeoulLocationCredit'

export function FacilityVisitSummary({ toilet, locale }: { toilet: ToiletDetailResponse; locale: Locale }) {
  const { text, note } = locale === 'ko' ? koreanOpening(toilet) : { text: detailOpeningText(toilet, locale), note: '' }
  const facts = locale === 'ko' ? koreanVisitFacts(toilet).slice(0, 2) : []
  return <div className="facility-visit">
    <p className="open-time">{text}{note && <span className="opening-note"> · {note}</span>}</p>
    {facts.length > 0 && <p className="visit-facts">{facts.join(' · ')}</p>}
    <SeoulLocationCredit locale={locale} toilet={toilet} />
  </div>
}
