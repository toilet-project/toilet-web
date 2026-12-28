import { previewAnnouncements, type AnnouncementPreviewDb } from '../../../../../server/previewAnnouncements.ts'

export const runtime = 'nodejs'

function handle(request: Request) {
  return previewAnnouncements(request, process.env.SITE_INDEXABLE, async () => {
    const { getCloudflareContext } = await import('@opennextjs/cloudflare')
    const { env } = await getCloudflareContext({ async: true })
    return (env as Record<string, unknown>).ANNOUNCEMENTS_PREVIEW as AnnouncementPreviewDb | undefined
  })
}

export { handle as GET, handle as POST }
