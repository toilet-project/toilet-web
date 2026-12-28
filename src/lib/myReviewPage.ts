import { ReviewApiError, type ReviewPage, type StoredReview } from './reviewApi.ts'

type ReviewPosition = { page: number; cursors: (string | null)[] }
export const firstReviewPage: ReviewPosition = { page: 0, cursors: [null] }

// Retain page boundaries only. An older focused review is a separate detail,
// never a reason to read intervening pages or append an eleventh list row.
export async function readReviewPage(
  api: { read: (cursor: string | null) => Promise<ReviewPage>; detail: (id: string) => Promise<StoredReview> },
  position: ReviewPosition,
  focus: { reviewId: string; toiletId: number } | null = null,
) {
  const { page } = position
  const cursors = position.cursors.slice(0, page + 1)
  const [result, focused] = await Promise.all([
    api.read(cursors[page]),
    focus && api.detail(focus.reviewId),
  ])
  if (focused && focused.toiletId !== focus?.toiletId)
    throw new ReviewApiError('INVALID_RESPONSE', '기존 리뷰의 화장실을 확인하지 못했어요.')
  if (result.nextCursor) {
    if (cursors.includes(result.nextCursor)) throw new ReviewApiError('INVALID_RESPONSE', '리뷰 목록을 확인하지 못했어요.')
    cursors.push(result.nextCursor)
  }
  const separate = focused && !result.items.some(item => item.id === focused.id) ? focused : null
  return { items: result.items, separate, position: { page, cursors } }
}
