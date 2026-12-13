import { createPageMetadata } from '@/constants/seoMetadata'

export const metadata = createPageMetadata({
  title: 'Remote Laboratory Access FAQ',
  description: 'Answers about finding remote labs, institutional sign-in, reservations, service credits, and using simulations in DecentraLabs Marketplace.',
  path: '/faq',
})

export { default } from '@/components/faq/FAQPage'
