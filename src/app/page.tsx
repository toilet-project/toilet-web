import { HomePage } from '../components/HomePage'
import { homeMetadata } from '../i18n/pageSeo'

export const metadata = homeMetadata('ko')

export default function Page() {
  return <HomePage locale="ko" />
}
