import { SITE_METADATA, SITE_NAME } from '@/constants/seoMetadata'

export const dynamic = 'force-static'

export function GET() {
  return Response.json({
    site: SITE_NAME,
    primaryLanguage: 'en',
    localizedPageRoutesAvailable: false,
    metadataTranslations: SITE_METADATA,
  }, {
    headers: {
      'Cache-Control': 'public, max-age=86400, s-maxage=86400',
    },
  })
}
