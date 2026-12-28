import { homePreviewResponse } from '../../../server/homePreviewHandler.ts'

export const runtime = 'nodejs'

export function GET(request: Request) {
  return homePreviewResponse(request, process.env)
}
