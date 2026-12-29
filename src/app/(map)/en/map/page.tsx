import { MapDocument } from '../../map/MapDocument'
import { mapMetadata } from '../../../../i18n/mapPageSeo'

export const metadata = mapMetadata('en')

export default function MapPage() {
  return <MapDocument locale="en" />
}
