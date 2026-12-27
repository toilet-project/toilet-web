import type { Locale } from './locale'

type Feature = { title: string; description: string; guide: string; action: string }
type PromotionCopy = {
  label: string; play: string; pause: string
  achievements: Feature
  experience: Feature
}

const traditional: PromotionCopy = {
  label: '新功能介紹', play: '自動播放', pause: '暫停自動播放',
  achievements: {
    title: '留下評論，解鎖成就', description: '在各區留下首則合資格的評論，收集社區徽章。',
    guide: '成就說明', action: '我的成就',
  },
  experience: {
    title: '累積經驗值，提升等級', description: '每天登入並留下評論，解鎖新的紙捲等級。',
    guide: '經驗值說明', action: '我的經驗值',
  },
}

export const homePromotion: Record<Locale, PromotionCopy> = {
  ko: {
    label: '새 기능 안내', play: '배너 자동 재생', pause: '배너 자동 재생 일시정지',
    achievements: {
      title: '리뷰로 쌓는 나의 업적', description: '동네마다 첫 리뷰로 배지를 모아보세요.',
      guide: '업적 안내', action: '내 업적 보러가기',
    },
    experience: {
      title: '경험치로 레벨 올리기', description: '출석과 리뷰로 경험치를 모아 휴지 등급을 올려보세요.',
      guide: '경험치 안내', action: '내 경험치 보기',
    },
  },
  en: {
    label: 'New features', play: 'Play slideshow', pause: 'Pause slideshow',
    achievements: {
      title: 'Collect local badges', description: 'Earn a badge with your first eligible review in each district.',
      guide: 'Badge guide', action: 'My achievements',
    },
    experience: {
      title: 'Level up with XP', description: 'Earn XP from daily visits and reviews to unlock new rolls.',
      guide: 'XP guide', action: 'My XP',
    },
  },
  ja: {
    label: '新機能のご案内', play: '自動再生', pause: '自動再生を一時停止',
    achievements: {
      title: 'レビューで実績を獲得', description: '各地区で初めてレビューが認められると、バッジがもらえます。',
      guide: '実績ガイド', action: '自分の実績を見る',
    },
    experience: {
      title: '経験値でレベルアップ', description: '毎日のログインとレビューで経験値を集めて、ロールのランクを上げよう。',
      guide: '経験値ガイド', action: '自分の経験値',
    },
  },
  'zh-CN': {
    label: '新功能介绍', play: '自动播放', pause: '暂停自动播放',
    achievements: {
      title: '留下评价，解锁成就', description: '在各区留下首条符合条件的评价，收集街区徽章。',
      guide: '成就说明', action: '我的成就',
    },
    experience: {
      title: '累积经验值，提升等级', description: '每天登录并留下评价，解锁新的纸卷等级。',
      guide: '经验值说明', action: '我的经验值',
    },
  },
  'zh-TW': traditional,
  'zh-HK': traditional,
}
