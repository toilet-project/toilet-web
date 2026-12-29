import type { Locale } from './locale'

export const homeCopy: Record<Locale, { title: string; heading: string; intro: string; description: string; shareDescription?: string; regions: string }> = {
  ko: {
    title: '급똥 | 내 주변 화장실 찾기 · 전국 공중화장실 지도',
    heading: '내 주변 화장실 찾기',
    intro: '가까운 공중·개방 화장실의 위치와 개방시간, 편의시설을 확인하세요.',
    description: '내 주변 화장실을 거리순으로 최대 3곳까지 확인하세요. 전국 공중화장실 지도에서 24시간 개방하는 곳도 찾을 수 있어요.',
    shareDescription: '갑자기 화장실이 급할 때, 급똥에서 가까운 화장실을 찾아보세요. 개방시간부터 편의시설, 이용 후기까지 한눈에 확인하세요.',
    regions: '지역별 화장실 지도',
  },
  en: {
    title: 'Find Nearby Public Restrooms in Korea | Geupddong',
    heading: 'Find nearby public restrooms in Korea',
    intro: 'Find restrooms near you and check opening hours and amenities.',
    description: 'See up to three public restrooms near you in Korea, sorted by distance. Browse regional maps to check opening hours and amenities before you go.',
    regions: 'Browse restroom maps by region',
  },
  ja: {
    title: '韓国で近くの公衆トイレを探す | Geupddong',
    heading: '韓国で近くの公衆トイレを探す',
    intro: '近くの公衆トイレの場所や利用時間、設備を確認できます。',
    description: '韓国の公衆トイレを現在地から近い順に最大3か所表示します。地域別の地図で、目的地周辺のトイレの利用時間や設備も確認できます。',
    regions: '地域別のトイレ地図',
  },
  'zh-CN': {
    title: '韩国公厕查询 | Geupddong',
    heading: '在韩国查找附近的公厕',
    intro: '查找附近的公厕，查看开放时间和设施信息。',
    description: '在韩国查找附近的公厕，按距离从近到远显示，最多3座。也可以按地区查询目的地周边的公厕，提前了解开放时间和设施。',
    regions: '按地区浏览公厕地图',
  },
  'zh-TW': {
    title: '韓國公廁查詢 | Geupddong',
    heading: '在韓國尋找附近的公廁',
    intro: '尋找附近的公廁，查看開放時間與設施資訊。',
    description: '在韓國尋找附近的公廁，依距離由近到遠顯示，最多 3 間。也能透過地區地圖查詢目的地周邊公廁的開放時間與設施。',
    regions: '依地區瀏覽公廁地圖',
  },
  'zh-HK': {
    title: '韓國公廁搜尋 | Geupddong',
    heading: '在韓國尋找附近的公廁',
    intro: '尋找附近的公廁，查看開放時間及設施。',
    description: '在韓國尋找附近的公廁，按距離由近至遠列出最多 3 個。亦可按地區搜尋目的地附近的公廁，預先查看開放時間及設施。',
    regions: '按地區瀏覽公廁地圖',
  },
}
