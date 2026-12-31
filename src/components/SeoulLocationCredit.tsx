import type { ToiletDetailResponse } from '../api/toilets'
import type { Locale } from '../i18n/locale'

const dataset = '서울시 공중화장실 위치정보'
const datasetUrl = 'https://data.seoul.go.kr/dataList/OA-22586/S/1/datasetView.do'
const labels = {
  ko: { map: '일부 위치 자료', district: '광진구 일부 위치 자료', checked: '위치 대조 자료' },
  en: { map: 'Some locations', district: 'Some Gwangjin-gu locations', checked: 'Location cross-check' },
  ja: { map: '一部の位置情報', district: '広津区の一部の位置情報', checked: '位置の照合資料' },
  'zh-CN': { map: '部分位置数据', district: '广津区部分位置数据', checked: '位置核对资料' },
  'zh-TW': { map: '部分位置資料', district: '廣津區部分位置資料', checked: '位置核對資料' },
  'zh-HK': { map: '部分位置資料', district: '廣津區部分位置資料', checked: '位置核對資料' },
} satisfies Record<Locale, Record<'map' | 'district' | 'checked', string>>

type Props = {
  locale: Locale
  toilet?: Pick<ToiletDetailResponse, 'id' | 'region' | 'dataSource'>
}

export function SeoulLocationCredit({ locale, toilet }: Props) {
  // 배나무터공원은 좌표 적용 전에도 대조가 끝난 곳이다. 다른 시설은 개별 출처를 추정하지 않는다.
  const checked = toilet?.id === 905
  if (toilet && !checked && (toilet.region?.sigunguCode !== '11215' || toilet.dataSource !== 'PUBLIC_DATA')) return null
  const label = labels[locale]
  return <small className="seoul-location-credit">
    {checked ? label.checked : toilet ? label.district : label.map} ·{' '}
    <a href={datasetUrl} lang="ko" title={dataset} target="_blank" rel="noopener noreferrer">
      서울특별시 공공데이터{checked && <> · <span>{dataset}</span></>}
    </a>
  </small>
}
