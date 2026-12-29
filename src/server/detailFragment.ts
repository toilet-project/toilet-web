import { createHash } from 'node:crypto'
import type { DetailPresentation } from '../lib/detailPresentation'
import { renderDetailFragment } from './detailFragmentTemplate'
import { DETAIL_FRAGMENT_TEMPLATE } from './detailFragmentVersion'

export type DetailFragment = { html: string; fingerprint: string }

// Keep the existing public HTML and its identity stable across shell releases.
export function createDetailFragment(model: DetailPresentation): DetailFragment {
  const fingerprint = createHash('sha256')
    .update(JSON.stringify({ template: DETAIL_FRAGMENT_TEMPLATE, model }))
    .digest('hex')
  return { html: renderDetailFragment(model), fingerprint }
}
