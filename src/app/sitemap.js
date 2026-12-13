import { getPublicListedLabs } from '@/server/market/publicMarketLabSeo'
import { getPublicSiteUrl } from '@/utils/seo/siteUrl'

export const revalidate = 3600

const PUBLIC_PAGES = [
  '/',
  '/about',
  '/faq',
  '/contact',
  '/security',
  '/privacy',
  '/terms',
  '/cookies',
]
const MAX_SITEMAP_URLS = 50_000

export default async function sitemap() {
  const siteUrl = getPublicSiteUrl()
  const urls = PUBLIC_PAGES.map((path) => ({ url: `${siteUrl}${path}` }))

  try {
    const labs = await getPublicListedLabs({ maxResults: MAX_SITEMAP_URLS - urls.length })
    for (const lab of labs) {
      const id = String(lab?.id ?? '')
      if (/^\d+$/.test(id)) urls.push({ url: `${siteUrl}/lab/${encodeURIComponent(id)}` })
    }
  } catch {
    // Keep the editorial URLs available if a temporary catalogue dependency fails.
  }

  return urls
}
