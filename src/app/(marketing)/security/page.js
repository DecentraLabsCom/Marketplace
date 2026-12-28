import GovernancePage from '@/components/governance/GovernancePage'
import { createPageMetadata } from '@/constants/seoMetadata'

export const metadata = createPageMetadata({
  title: 'Security and Responsible Disclosure',
  description: 'Review DecentraLabs Marketplace security information and learn how to report a vulnerability responsibly.',
  path: '/security',
})

export default function SecurityPage() {
  return <GovernancePage kind="security" />
}
