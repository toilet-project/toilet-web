import { MapRouteBridge } from '../../../components/MapRouteBridge'
import { mapMetadata, mapStructuredData } from '../../../i18n/mapPageSeo'
import { safeJsonLd } from '../../../lib/seo'
import styles from './MapGuide.module.css'

export const metadata = mapMetadata('ko')

export default function MapPage() {
  return <>
    <MapRouteBridge locale="ko" />
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(mapStructuredData()) }} />
    <details className={styles.guide}>
      <summary>
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
          <circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-9v.5" />
        </svg>
        지도 이용 안내
      </summary>
      <section className={styles.panel}>
        <h2>가까운 화장실 찾는 법</h2>
        <p><strong>현재 위치</strong>를 누르면 주변 화장실을 가까운 순서로 볼 수 있어요. 위치를 허용하지 않아도 주소나 장소를 검색할 수 있어요.</p>
        <p>지도에서 원하는 지점을 누르면 거리 기준이 바뀌어요. 거리는 직선 기준이라 실제 걷는 거리와 다를 수 있어요.</p>
        <p><strong>24시간</strong>이나 <strong>기저귀</strong> 등 필요한 조건을 고른 뒤 지도 핀이나 목록의 화장실 이름을 눌러 주소와 개방시간을 확인하세요.</p>
        <nav aria-label="화장실 더 찾아보기">
          <a href="/">급똥 홈</a>
          <a href="/regions">지역별 화장실 찾기</a>
        </nav>
      </section>
    </details>
  </>
}
