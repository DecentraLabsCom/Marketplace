import dynamic from 'next/dynamic'
import {
  toPublicMarketSnapshot,
} from '@/server/market/getMarketLabsSnapshot'
import { getMarketCatalogueSnapshot } from '@/server/market/getMarketCatalogueSnapshot'
import { DEFAULT_SITE_METADATA, createPageMetadata } from '@/constants/seoMetadata'

export const metadata = createPageMetadata({
  title: DEFAULT_SITE_METADATA.title,
  description: DEFAULT_SITE_METADATA.description,
  path: '/',
})

const Market = dynamic(() => import('@/components/home/Market'), {
  loading: () => (
    <div className="container mx-auto px-4 py-6">
      <div className="animate-pulse space-y-4">
        <div className="h-10 bg-white/10 rounded" />
        <div className="h-24 bg-white/10 rounded" />
        <div className="h-80 bg-white/10 rounded" />
      </div>
    </div>
  )
})

export default async function HomePage() {
  const initialMarketSnapshot = process.env.E2E_TEST === 'true'
    ? null
    : toPublicMarketSnapshot(
      await getMarketCatalogueSnapshot({ includeUnlisted: false }),
    )

  return (
    <div>
      <div className="relative bg-cover bg-center text-white pt-8 pb-4 text-center">
        <div className="absolute inset-0"></div>
        <div className="relative z-10">
          <h1 className="text-3xl font-bold mb-2">Discover remote STEM laboratories</h1>
          <p className="text-base">University and vocational students and instructors can explore remote labs and engineering simulations, then reserve practical sessions through their institution.</p>
          <div className="mt-4 border-t-4 border-brand w-80 mx-auto" />
        </div>
      </div>
      <Market initialMarketSnapshot={initialMarketSnapshot} />
    </div>
  )
}
