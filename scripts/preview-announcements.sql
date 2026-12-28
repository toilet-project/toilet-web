-- Only for geupddong-announcements-preview. The API manages production with Flyway.
CREATE TABLE IF NOT EXISTS announcement (
  announcement_id INTEGER PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 100),
  content TEXT NOT NULL CHECK (length(content) BETWEEN 1 AND 5000),
  visible INTEGER NOT NULL DEFAULT 0 CHECK (visible IN (0,1)),
  published_at TEXT,
  CHECK (visible = 0 OR published_at IS NOT NULL)
);
CREATE INDEX IF NOT EXISTS idx_announcement_public ON announcement(visible, published_at, announcement_id);
INSERT INTO announcement (announcement_id, title, content, visible, published_at)
VALUES (1, '가까운 화장실 3곳을 홈에서 바로 확인하세요',
'급할 땐 홈에서 가장 가까운 화장실을 눌러 보세요. 위치를 허용하면 직선거리 순으로 3곳이 표시돼요.

위치가 다르게 나오나요?
‘직접 설정’에서 주소나 장소를 검색하거나 카카오맵에 핀을 찍고 ‘이 위치로 설정’을 눌러 주세요.

우리 동네에서 어디를 많이 찾나요?
‘인기 화장실’에서 조회수, 리뷰 수, 좋아요 순으로 살펴볼 수 있어요.

출석과 리뷰로 경험치를 모아 보세요. 홈 배너에서 내 업적과 경험치를, ‘경험치 랭킹’에서 순위와 등급을 확인할 수 있어요.', 1, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
ON CONFLICT(announcement_id) DO NOTHING;
