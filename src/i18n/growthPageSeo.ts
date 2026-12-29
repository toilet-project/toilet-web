import type { Metadata } from 'next'
import type { Locale } from './locale'
import { growthText } from './growthText.ts'
import { socialMetadata } from './pageSeo.ts'
import { publicPageSignals } from './publicPageSeo.ts'

const descriptions = {
  ko: {
    ranks: '급똥에서 흰색 휴지부터 검정 휴지까지 일곱 등급과 각 등급에 필요한 레벨, 누적 경험치를 확인하세요.',
    levels: '급똥에서 출석과 리뷰로 경험치를 모으는 방법을 알아보고 목표 레벨까지 필요한 경험치를 계산해 보세요.',
  },
  en: {
    ranks: 'Explore all seven Geupddong roll ranks, from white to black, and see the level and total XP needed for each.',
    levels: 'Learn how to earn XP with check-ins and reviews on Geupddong and calculate how much XP you need for your next level.',
  },
  ja: {
    ranks: '白から黒まで、Geupddongの7つのロールランクと、各ランクに必要なレベルや累計経験値を確認できます。',
    levels: 'チェックインやレビューで経験値を獲得する方法を確認し、目標レベルまでに必要な経験値を計算できます。',
  },
  'zh-CN': {
    ranks: '查看 Geupddong 从白色到黑色的七种纸卷等级，了解每一档所需的级别和累计经验值。',
    levels: '了解如何通过签到和撰写评论获得经验值，并计算达到目标等级还需要多少经验值。',
  },
  'zh-TW': {
    ranks: '查看 Geupddong 從白色到黑色的七種紙捲等級，以及各階段所需的等級和累積經驗值。',
    levels: '了解如何透過簽到和撰寫評論獲得經驗值，並計算升到目標等級還需要多少經驗值。',
  },
  'zh-HK': {
    ranks: '查看 Geupddong 由白色到黑色的七種紙捲等級，以及各階段所需的級別和累積經驗值。',
    levels: '了解如何透過簽到及撰寫評論賺取經驗值，並計算升至目標等級尚需多少經驗值。',
  },
} satisfies Record<Locale, { ranks: string; levels: string }>

export function growthMetadata(section: 'ranks' | 'levels', locale: Locale): Metadata {
  const t = growthText(locale)
  const title = `${section === 'ranks' ? t.rankGuide : t.levelGuide} | ${locale === 'ko' ? '급똥' : 'Geupddong'}`
  const description = descriptions[locale][section]
  const signals = publicPageSignals(`/growth/${section}`, locale)
  return { title: { absolute: title }, description, ...signals,
    ...socialMetadata(title, description, signals.alternates.canonical, locale) }
}
