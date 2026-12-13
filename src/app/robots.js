import { getPublicSiteUrl, isPreviewDeployment } from '@/utils/seo/siteUrl'

export default function robots() {
  if (isPreviewDeployment()) {
    return {
      rules: { userAgent: '*', disallow: '/' },
    }
  }

  return {
    rules: {
      userAgent: '*',
      allow: '/',
      disallow: ['/api/'],
    },
    sitemap: `${getPublicSiteUrl()}/sitemap.xml`,
  }
}
