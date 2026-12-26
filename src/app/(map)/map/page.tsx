import { MapRouteBridge } from '../../../components/MapRouteBridge'
import { mapMetadata } from '../../../i18n/mapPageSeo'

export const metadata = mapMetadata('ko')

export default function MapPage() {
  return <MapRouteBridge locale="ko" />
}
