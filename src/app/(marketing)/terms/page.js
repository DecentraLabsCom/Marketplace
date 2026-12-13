import GovernancePage from '@/components/governance/GovernancePage'
import { createPageMetadata } from '@/constants/seoMetadata'

export const metadata = createPageMetadata({
  title: 'Terms of Use',
  description: 'Read the terms that apply when institutions, students, educators, and laboratory providers use DecentraLabs Marketplace.',
  path: '/terms',
})

export default function TermsPage() {
  return <GovernancePage kind="terms" />
}
