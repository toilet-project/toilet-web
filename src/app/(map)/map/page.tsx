import { mapMetadata } from '../../../i18n/mapPageSeo'
import { MapDocument } from './MapDocument'

export const metadata = mapMetadata('ko')

export default function MapPage() {
  return <MapDocument locale="ko" />
}
