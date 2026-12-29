import { MapRouteBridge } from '../../../components/MapRouteBridge'
import type { Locale } from '../../../i18n/locale'
import { mapFilterCopy } from '../../../i18n/mapFilterCopy'
import { mapStructuredData } from '../../../i18n/mapPageSeo'
import { message } from '../../../i18n/messages'
import { localizedPublicPath } from '../../../i18n/routes'
import { safeJsonLd } from '../../../lib/seo'
import styles from './MapGuide.module.css'

function guideCopy(locale: Locale) {
  const location = <strong>{message(locale, 'map.currentLocation')}</strong>
  const hours = <strong>{mapFilterCopy[locale].hours}</strong>
  const diaper = <strong>{mapFilterCopy[locale].diaper}</strong>
  switch (locale) {
    case 'ko': return {
      summary: '지도 이용 안내', heading: '가까운 화장실 찾는 법',
      search: <>{location}를 누르면 주변 화장실을 가까운 순서로 볼 수 있어요. 위치를 허용하지 않아도 주소나 장소를 검색할 수 있어요.</>,
      distance: '지도에서 원하는 지점을 누르면 거리 기준이 바뀌어요. 거리는 직선 기준이라 실제 걷는 거리와 다를 수 있어요.',
      filters: <>{hours}이나 {diaper} 등 필요한 조건을 고른 뒤 지도 핀이나 목록의 화장실 이름을 눌러 주소와 개방시간을 확인하세요.</>,
      nav: '화장실 더 찾아보기', home: '급똥 홈', regions: '지역별 화장실 찾기',
    }
    case 'en': return {
      summary: 'Map guide', heading: 'Find a nearby restroom',
      search: <>Select {location} to see the nearest restrooms first. You can also search by address or place name without sharing your location.</>,
      distance: 'Select a point on the map to measure distances from there. Distances are in a straight line, so your walking route may be longer.',
      filters: <>Choose a filter such as {hours} or {diaper}. Select a map pin or a restroom name in the list to see the address and opening hours.</>,
      nav: 'More ways to find restrooms', home: 'Geupddong home', regions: 'Browse by region',
    }
    case 'ja': return {
      summary: '地図の使い方', heading: '近くのトイレを探す',
      search: <>「{location}」を押すと、近い順にトイレが表示されます。位置情報を許可しなくても、住所や地名で検索できます。</>,
      distance: '地図上の地点を選ぶと、そこからの距離に切り替わります。表示は直線距離のため、実際に歩く距離とは異なります。',
      filters: <>「{hours}」や「{diaper}」で絞り込めます。地図のピンや一覧のトイレ名を押すと、住所と利用時間を確認できます。</>,
      nav: 'ほかの探し方', home: 'Geupddong ホーム', regions: '地域から探す',
    }
    case 'zh-CN': return {
      summary: '地图指南', heading: '如何查找附近的公厕',
      search: <>点击“{location}”，按距离从近到远查看公厕。即使不允许定位，也可以输入地址或地点名称搜索。</>,
      distance: '点击地图上的任意地点，即可查看从该处到各公厕的直线距离。实际步行距离可能更长。',
      filters: <>可按“{hours}”或“{diaper}”等条件筛选。点击地图标记或列表中的公厕名称，查看地址和开放时间。</>,
      nav: '其他查找方式', home: 'Geupddong 首页', regions: '按地区查找公厕',
    }
    case 'zh-TW': return {
      summary: '地圖使用說明', heading: '如何尋找附近的公廁',
      search: <>點選「{location}」，就能依距離由近到遠查看公廁。不開啟定位也能輸入地址或地名搜尋。</>,
      distance: '點選地圖上的任一地點，即可查看從該處到各間公廁的直線距離。實際步行距離可能較長。',
      filters: <>可依「{hours}」或「{diaper}」等條件篩選。點選地圖標記或清單中的公廁名稱，查看地址與開放時間。</>,
      nav: '其他查詢方式', home: 'Geupddong 首頁', regions: '依地區尋找公廁',
    }
    case 'zh-HK': return {
      summary: '地圖使用指南', heading: '如何尋找附近的公廁',
      search: <>按「{location}」，即可按距離由近至遠查看公廁。即使不分享位置，亦可輸入地址或地點名稱搜尋。</>,
      distance: '在地圖上選擇地點，即可查看由該處前往各公廁的直線距離。實際步行距離可能較長。',
      filters: <>可按「{hours}」或「{diaper}」等條件篩選。按地圖標記或列表中的公廁名稱，查看地址及開放時間。</>,
      nav: '其他搜尋方式', home: 'Geupddong 主頁', regions: '按地區搜尋公廁',
    }
  }
}

export function MapDocument({ locale }: { locale: Locale }) {
  const copy = guideCopy(locale)
  return <>
    <MapRouteBridge locale={locale} />
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(mapStructuredData(locale)) }} />
    <details className={styles.guide}>
      <summary>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-9v.5" />
        </svg>
        {copy.summary}
      </summary>
      <section className={styles.panel}>
        <h2>{copy.heading}</h2>
        <p>{copy.search}</p>
        <p>{copy.distance}</p>
        <p>{copy.filters}</p>
        <nav aria-label={copy.nav}>
          <a href={localizedPublicPath('/', locale)!}>{copy.home}</a>
          <a href={localizedPublicPath('/regions', locale)!}>{copy.regions}</a>
        </nav>
      </section>
    </details>
  </>
}
