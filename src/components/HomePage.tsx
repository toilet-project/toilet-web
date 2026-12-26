import { ENGLISH_UI_ENABLED } from '../i18n/feature'
import { LOCALE_OPTIONS, type Locale } from '../i18n/locale'
import { message } from '../i18n/messages'
import { homeCopy, homeStructuredData } from '../i18n/pageSeo'
import { localizedPublicPath } from '../i18n/routes'
import { localizedRegionPath, provinces, regionName } from '../lib/regions'
import { safeJsonLd } from '../lib/seo'
import { BrandWordmark } from './BrandWordmark'
import { HeaderIcon } from './HeaderIcon'
import { HomePreferences } from './HomePreferences'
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

function Languages({ locale }: { locale: Locale }) {
  const current = LOCALE_OPTIONS.find(option => option.locale === locale)!
  return <details className={styles.languages}>
    <summary aria-label={message(locale, 'language.choose')}>
      <svg viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="10" /><ellipse cx="12" cy="12" rx="4.5" ry="10" /><path d="M2 12h20" />
      </svg>
      <span>{current.name}</span><Chevron />
    </summary>
    <div>
      {LOCALE_OPTIONS.map(option =>
        <a key={option.locale} href={localizedPublicPath('/', option.locale)!} lang={option.languageTag}
          aria-current={option.locale === locale ? 'page' : undefined}>{option.name}</a>
      )}
    </div>
  </details>
}

export function HomePage({ locale }: { locale: Locale }) {
  const copy = homeCopy[locale]
  const path = (route: string) => localizedPublicPath(route, locale)!
  const map = path('/map')
  const search = message(locale, 'map.search')
  return <div className={styles.home}>
    <HomePreferences locale={locale} mapPath={map} />
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(homeStructuredData(locale)) }} />
    <header className={styles.header}>
      <a className={styles.brand} href={path('/')} aria-label={message(locale, 'map.home')}>
        <BrandWordmark locale={locale} withSymbol />
      </a>
      <nav>
        <a href={map}>{message(locale, 'nav.map')}</a>
        <a href={path('/regions')}>{message(locale, 'nav.community')}</a>
      </nav>
      {ENGLISH_UI_ENABLED && <Languages locale={locale} />}
      <a href={path('/account')} className={styles.account} aria-label={message(locale, 'nav.account')}>
        <HeaderIcon name="account" /><span>{message(locale, 'nav.account')}</span>
      </a>
    </header>
    <main>
      <section className={styles.hero}>
        <div className={styles.content}>
          <div className={styles.heading}>
            <h1>{copy.heading}</h1>
            <p>{copy.intro}</p>
          </div>
          <img className={styles.art} src="/home-map.svg" width="560" height="416" alt="" />
          <div className={styles.find}>
            <a href={map + '?nearby=1'} className={styles.nearby}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <circle cx="12" cy="12" r="8" /><circle cx="12" cy="12" r="3" fill="currentColor" stroke="none" />
                <path d="M12 1v3m0 16v3M1 12h3m16 0h3" />
              </svg>
              {actions[locale].nearby}
            </a>
            <form action={map} method="get" role="search">
              <input type="search" name="q" placeholder={search} aria-label={search} required minLength={2} maxLength={100}
                pattern={String.raw`.*\S.*\S.*`} />
              <button type="submit" aria-label={search}>
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7.5" /><path d="m16 16 5 5" /></svg>
              </button>
            </form>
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
}
