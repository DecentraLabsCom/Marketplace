import GovernancePage from '@/components/governance/GovernancePage'
import { createPageMetadata } from '@/constants/seoMetadata'

export const metadata = createPageMetadata({
  title: 'Cookies and Browser Storage',
  description: 'Learn how DecentraLabs Marketplace uses cookies and browser storage to support sign-in, security, and application preferences.',
  path: '/cookies',
})

export default function CookiesPage() {
  return <GovernancePage kind="cookies" />
}
