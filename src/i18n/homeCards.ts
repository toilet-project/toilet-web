import type { Locale } from './locale'

const ko = {
  changePlace: '직접 설정', chosen: '선택 위치', estimated: '추정 위치', pickTitle: '기준 위치 설정',
  pickHint: '주소나 장소를 선택하면 그곳을 기준으로 가까운 화장실과 지역 인기 목록을 보여드려요.',
  returnToDevice: '현재 위치로 돌아가기', estimateHint: '기기에서 추정한 오차 반경이에요. 실제 위치와 다르면 직접 설정해 주세요.',
  nearest: '가까운 화장실', popular: '인기 화장실', ranking: '경험치 랭킹',
  refreshLocation: '현재 위치 새로고침', allowLocation: '위치 허용', blocked: '위치 차단됨', requestAgain: '다시 요청',
  settings: '위치 권한 설정', locationHelp: '브라우저의 사이트 설정에서 이 사이트의 위치 권한을 ‘허용’으로 바꿔 주세요. 휴대폰에서는 기기 설정의 브라우저 위치 권한도 확인해 주세요.', lastLocation: '갱신 실패 · 이전 위치',
  locate: '현재 위치로 찾기', locating: '위치를 확인하고 있어요.', prompt: '위치를 허용하면 주변 화장실을 가까운 순서로 보여드려요.',
  denied: '브라우저 설정에서 위치 접근을 허용해 주세요.', unavailable: '현재 위치를 확인하지 못했어요.', unsupported: '이 브라우저에서는 위치를 확인할 수 없어요.',
  noNearby: '5km 안에 등록된 화장실이 없어요.', district: '위치를 허용하면 우리 동네 인기 화장실을 볼 수 있어요.',
  noDistrict: '현재 위치의 시·군·구를 찾지 못했어요.', views: '조회수', reviews: '리뷰 수', likes: '좋아요', days: '최근 30일',
  empty: '아직 집계된 기록이 없어요.', failed: '목록을 불러오지 못했어요.', guide: '등급 안내', me: '나', member: '사용자', participant: '참여자',
  previous: '이전 페이지', next: '다음 페이지', guideDetail: '상세 정보 보기',
  rangeSuffix: '위', publicOnly: '프리뷰에서는 상위 10명까지만 볼 수 있어요.', map: '지도 열기', regions: '지역별 지도',
}
type Copy = Record<keyof typeof ko, string>
const en: Copy = {
  changePlace: 'Set location', chosen: 'Selected', estimated: 'Estimated location', pickTitle: 'Set a location',
  pickHint: 'Choose an address or place to see nearby and popular restrooms in that area.',
  returnToDevice: 'Use my current location', estimateHint: 'Estimated by your device. If it looks wrong, set a location manually.',
  nearest: 'Nearby restrooms', popular: 'Popular restrooms', ranking: 'XP leaderboard',
  refreshLocation: 'Refresh location', allowLocation: 'Allow location', blocked: 'Location blocked', requestAgain: 'Try again',
  settings: 'Location access', locationHelp: 'Allow location for this site in your browser settings. On a phone, also check the browser’s location permission in device settings.', lastLocation: 'Refresh failed · Last location',
  locate: 'Use my location', locating: 'Finding your location…', prompt: 'Allow location access to see nearby restrooms sorted by distance.',
  denied: 'Allow location access in your browser settings.', unavailable: 'Could not find your location.', unsupported: 'Location is unavailable in this browser.',
  noNearby: 'No restrooms listed within 5 km.', district: 'Allow location access to see popular restrooms in your district.',
  noDistrict: 'We couldn’t identify your district.', views: 'Views', reviews: 'Reviews', likes: 'Likes', days: 'Last 30 days',
  empty: 'No activity yet.', failed: 'Could not load the list.', guide: 'Rank guide', me: 'Me', member: 'Member', participant: 'Participant',
  previous: 'Previous page', next: 'Next page', guideDetail: 'View details',
  rangeSuffix: '', publicOnly: 'Preview shows the top 10 only.', map: 'Open map', regions: 'Regional map',
}
const ja: Copy = {
  changePlace: '手動設定', chosen: '選択地点', estimated: '推定位置', pickTitle: '基準点を設定',
  pickHint: '住所や場所を選ぶと、周辺のトイレとその地域で人気のトイレが表示されます。',
  returnToDevice: '現在地に戻る', estimateHint: '端末が推定した誤差半径です。位置が異なる場合は手動で設定してください。',
  nearest: '近くのトイレ', popular: '人気のトイレ', ranking: '経験値ランキング',
  refreshLocation: '現在地を更新', allowLocation: '位置情報を許可', blocked: '位置情報がブロックされています', requestAgain: '再試行',
  settings: '位置情報の設定', locationHelp: 'ブラウザのサイト設定で位置情報を許可してください。スマートフォンでは端末の設定でブラウザの位置情報の権限も確認してください。', lastLocation: '更新失敗 · 前回の位置',
  locate: '現在地から探す', locating: '現在地を確認中です。', prompt: '位置情報を許可すると、近くのトイレを距離順に表示します。',
  denied: 'ブラウザの設定で位置情報を許可してください。', unavailable: '現在地を取得できませんでした。', unsupported: 'このブラウザでは位置情報を利用できません。',
  noNearby: '5km以内に登録されたトイレはありません。', district: '位置情報を許可すると、地域で人気のトイレがわかります。',
  noDistrict: '現在の地域を特定できませんでした。', views: '閲覧数', reviews: 'レビュー数', likes: 'いいね', days: '過去30日間',
  empty: 'まだ記録がありません。', failed: '一覧を取得できませんでした。', guide: 'ランク案内', me: '自分', member: 'ユーザー', participant: '参加者',
  previous: '前のページ', next: '次のページ', guideDetail: '詳しく見る',
  rangeSuffix: '位', publicOnly: 'プレビューは上位10人のみ表示します。', map: '地図を開く', regions: '地域別地図',
}
const simplified: Copy = {
  changePlace: '手动设置', chosen: '所选地点', estimated: '估计位置', pickTitle: '设置参考位置',
  pickHint: '选择地址或地点，查看附近的卫生间和当地热门卫生间。',
  returnToDevice: '返回当前位置', estimateHint: '这是设备估计的误差半径。如果位置不准，请手动设置。',
  nearest: '附近的卫生间', popular: '热门卫生间', ranking: '经验值排行',
  refreshLocation: '刷新当前位置', allowLocation: '允许定位', blocked: '定位已被阻止', requestAgain: '重新请求',
  settings: '定位权限设置', locationHelp: '请在浏览器的网站设置中允许此网站访问您的位置。使用手机时，请同时检查设备设置中的浏览器定位权限。', lastLocation: '刷新失败 · 上次位置',
  locate: '按当前位置查找', locating: '正在获取位置…', prompt: '允许定位后，即可查看附近的卫生间和距离。',
  denied: '请在浏览器设置中允许定位。', unavailable: '无法获取当前位置。', unsupported: '此浏览器不支持定位。',
  noNearby: '5公里内没有已登记的卫生间。', district: '允许定位后，即可查看本区的热门卫生间。',
  noDistrict: '无法识别当前地区。', views: '浏览量', reviews: '评论数', likes: '点赞数', days: '最近30天',
  empty: '暂无记录。', failed: '无法加载列表。', guide: '等级说明', me: '我', member: '用户', participant: '参与者',
  previous: '上一页', next: '下一页', guideDetail: '查看详情',
  rangeSuffix: '名', publicOnly: '预览版仅显示前10名。', map: '打开地图', regions: '地区地图',
}
const traditional: Copy = {
  changePlace: '手動設定', chosen: '所選地點', estimated: '估計位置', pickTitle: '設定參考位置',
  pickHint: '選擇地址或地點，查看附近的洗手間和當地熱門洗手間。',
  returnToDevice: '返回目前位置', estimateHint: '這是裝置估計的誤差半徑。如果位置不準，請手動設定。',
  nearest: '附近的洗手間', popular: '熱門洗手間', ranking: '經驗值排行',
  refreshLocation: '更新目前位置', allowLocation: '允許定位', blocked: '定位已遭封鎖', requestAgain: '重新請求',
  settings: '定位權限設定', locationHelp: '請在瀏覽器的網站設定中允許此網站存取您的位置。使用手機時，也請確認裝置設定中的瀏覽器定位權限。', lastLocation: '更新失敗 · 上次位置',
  locate: '按目前位置搜尋', locating: '正在取得位置…', prompt: '允許定位後，即可查看附近的洗手間和距離。',
  denied: '請在瀏覽器設定中允許定位。', unavailable: '無法取得目前位置。', unsupported: '此瀏覽器不支援定位。',
  noNearby: '5公里內沒有已登記的洗手間。', district: '允許定位後，即可查看本區的熱門洗手間。',
  noDistrict: '無法識別目前地區。', views: '瀏覽次數', reviews: '評論數', likes: '讚好數', days: '最近30天',
  empty: '暫無紀錄。', failed: '無法載入清單。', guide: '等級說明', me: '我', member: '用戶', participant: '參與者',
  previous: '上一頁', next: '下一頁', guideDetail: '查看詳情',
  rangeSuffix: '名', publicOnly: '預覽版只顯示前10名。', map: '開啟地圖', regions: '地區地圖',
}

export const homeCards: Record<Locale, Copy> = {
  ko, en, ja, 'zh-CN': simplified, 'zh-TW': { ...traditional, likes: '按讚數' }, 'zh-HK': traditional,
}
