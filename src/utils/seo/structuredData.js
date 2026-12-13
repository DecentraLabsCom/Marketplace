import { DEFAULT_SITE_METADATA, SITE_NAME } from '@/constants/seoMetadata'

export function getSiteStructuredData(siteUrl) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${siteUrl}/#organization`,
        name: 'DecentraLabs',
        alternateName: SITE_NAME,
        url: siteUrl,
        logo: `${siteUrl}/DecentraLabs.png`,
        description: DEFAULT_SITE_METADATA.description,
      },
      {
        '@type': 'WebSite',
        '@id': `${siteUrl}/#website`,
        name: SITE_NAME,
        url: siteUrl,
        inLanguage: 'en',
        publisher: { '@id': `${siteUrl}/#organization` },
      },
    ],
  }
}

export const serializeStructuredData = (value) => JSON.stringify(value).replace(/</g, '\\u003c')
