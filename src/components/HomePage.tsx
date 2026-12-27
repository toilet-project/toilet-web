import { HomeMapLink } from './HomeMapLink'
import type { Locale } from '../i18n/locale'
import { message } from '../i18n/messages'
import { homeCopy, homeStructuredData } from '../i18n/pageSeo'
import { localizedPublicPath } from '../i18n/routes'
import { localizedRegionPath, provinces, regionName } from '../lib/regions'
import { safeJsonLd } from '../lib/seo'
import { SiteHeader } from './SiteHeader'
import { HeaderIcon } from './HeaderIcon'
import { HomePreferences } from './HomePreferences'
import './site-chrome.css'
import './growth/award-notice.css'
import styles from './HomePage.module.css'

const actions = {
  ko: { nearby: '현재 위치로 찾기', regions: '전체 지역 보기' },
  en: { nearby: 'Use my location', regions: 'All regions' },
  ja: { nearby: '現在地から探す', regions: '全地域を見る' },
  'zh-CN': { nearby: '使用当前位置查找', regions: '查看所有地区' },
  'zh-TW': { nearby: '使用目前位置搜尋', regions: '查看所有地區' },
  'zh-HK': { nearby: '使用目前位置搜尋', regions: '查看所有地區' },
} satisfies Record<Locale, { nearby: string; regions: string }>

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
    <SiteHeader path="/" />
    <HomePreferences locale={locale} mapPath={map} />
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(homeStructuredData(locale)) }} />
    <div className={styles.home}>
      <main>
        <section className={styles.hero}>
          <div className={styles.content}>
            <div className={styles.heading}>
              <h1>{copy.heading}</h1>
              <p>{copy.intro}</p>
            </div>
            <img className={styles.art} src="/home-map.svg" width="560" height="416" alt="" />
            <div className={styles.find}>
              <HomeMapLink href={map + '?nearby=1'} className={styles.nearby}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
                  <path d="M12 1v3m0 16v3M1 12h3m16 0h3" />
                </svg>
                {actions[locale].nearby}
              </HomeMapLink>
              <HomeMapLink href={map} className={styles.mapLink}>
                <HeaderIcon name="regions" />{message(locale, 'map.title')}<Chevron />
              </HomeMapLink>
            </div>
          </div>
        </section>
        <section className={styles.directory}>
          <div className={styles.sectionTitle}>
            <h2><HeaderIcon name="regions" />{copy.regions}</h2>
            <a href={path('/regions')}>{actions[locale].regions}<Chevron /></a>
          </div>
          <ul>
            {provinces.map(province => {
              const name = regionName(province, locale)
              const label = locale === 'ko' ? shortNames[province.code] ?? name : name
              return <li key={province.code}>
                <a href={path(localizedRegionPath(locale, province.code))} title={name}>{label}</a>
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
