import GovernancePage from '@/components/governance/GovernancePage'
import { createPageMetadata } from '@/constants/seoMetadata'

export const metadata = createPageMetadata({
  title: 'Privacy Notice',
  description: 'Read how DecentraLabs Marketplace handles personal information, institutional identity, browser storage, and privacy requests.',
  path: '/privacy',
})

export default function PrivacyPage() {
  return <GovernancePage kind="privacy" />
}
