import Link from 'next/link'
import { HomeCards } from './HomeCards'
import { SiteHeader } from './SiteHeader'
import type { Locale } from '../i18n/locale'
import { message } from '../i18n/messages'
import { homeCopy, homeStructuredData } from '../i18n/pageSeo'
import { localizedPublicPath } from '../i18n/routes'
import { localizedRegionPath, provinces, regionName } from '../lib/regions'
import { safeJsonLd } from '../lib/seo'
import { homeBootstrap } from '../lib/homeBootstrap'
import { HeaderIcon } from './HeaderIcon'
import { HomePreferences } from './HomePreferences'
import './site-chrome.css'
import './growth/award-notice.css'
import styles from './HomePage.module.css'

const actions = {
  ko: { regions: '전체 지역 보기' },
  en: { regions: 'All regions' },
  ja: { regions: '全地域を見る' },
  'zh-CN': { regions: '查看所有地区' },
  'zh-TW': { regions: '查看所有地區' },
  'zh-HK': { regions: '查看所有地區' },
} satisfies Record<Locale, { regions: string }>

const shortNames: Record<string, string> = {
  '11': '서울', '26': '부산', '27': '대구', '28': '인천', '12': '전남·광주', '30': '대전', '31': '울산', '36': '세종',
  '41': '경기', '51': '강원', '43': '충북', '44': '충남', '47': '경북', '48': '경남', '50': '제주', '52': '전북',
}

function Chevron() {
  return <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>
}

export function HomePage({ locale }: { locale: Locale }) {
  const copy = homeCopy[locale]
  const path = (route: string) => localizedPublicPath(route, locale)!
  const map = path('/map')
  return <div className="region-site-shell">
    <script data-home-start="" dangerouslySetInnerHTML={{ __html: homeBootstrap }} />
    <SiteHeader path="/" />
    <HomePreferences locale={locale} mapPath={map} />
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(homeStructuredData(locale)) }} />
    <div className={styles.home}>
      <main>
        <h1 className="sr-only">{copy.heading}</h1>
        <HomeCards />
        <section className={styles.directory}>
          <div className={styles.sectionTitle}>
            <h2><HeaderIcon name="regions" />{copy.regions}</h2>
            <Link prefetch={false} href={path('/regions')}>{actions[locale].regions}<Chevron /></Link>
          </div>
          <ul>
            {provinces.map(province => {
              const name = regionName(province, locale)
              const label = locale === 'ko' ? shortNames[province.code] ?? name : name
              return <li key={province.code}>
                <Link prefetch={false} href={path(localizedRegionPath(locale, province.code))} title={name}>{label}</Link>
              </li>
            })}
          </ul>
        </section>
      </main>
      <footer className={styles.footer}>
        <nav aria-label={message(locale, 'policy.links')}>
          {(['terms', 'privacy', 'location'] as const).map(kind =>
            <a key={kind} href={path('/policies/' + kind)}>{message(locale, `menu.${kind}`)}</a>
          )}
          <a href="mailto:privacy@geupddong.com">{message(locale, 'menu.contact')}</a>
        </nav>
        <small>© 2026 {locale === 'ko' ? '급똥' : 'Geupddong'}</small>
      </footer>
    </div>
  </div>
}
