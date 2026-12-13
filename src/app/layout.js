import 'react-datepicker/dist/react-datepicker.css'
import '@fortawesome/fontawesome-svg-core/styles.css'
import '@/styles/global.css'
import PropTypes from 'prop-types'
import { DEFAULT_SITE_METADATA, SITE_NAME } from '@/constants/seoMetadata'
import FontAwesomeConfig from '@/components/layout/FontAwesomeConfig'
import { getPublicSiteUrl, isPreviewDeployment } from '@/utils/seo/siteUrl'
import { getSiteStructuredData, serializeStructuredData } from '@/utils/seo/structuredData'

// The nonce in proxy.js is request-specific, so every document must be rendered
// on demand for Next.js to propagate it to generated script tags.
export const dynamic = 'force-dynamic'

const marketplaceBaseUrl = getPublicSiteUrl()
const siteStructuredData = serializeStructuredData(getSiteStructuredData(marketplaceBaseUrl))

export const metadata = {
    metadataBase: new URL(marketplaceBaseUrl),
    title: DEFAULT_SITE_METADATA.title,
    applicationName: SITE_NAME,
    description: DEFAULT_SITE_METADATA.description,
    verification: {
      other: {
        'naver-site-verification': '14a4f7118174fabdb58ce5d0c4c1dc4c55dbdf3e',
      },
    },
    keywords: [
      'remote laboratories',
      'university STEM labs',
      'vocational education labs',
      'engineering experiments',
      'FMU simulations',
      'online laboratories',
    ],
    robots: isPreviewDeployment()
      ? { index: false, follow: false }
      : {
        index: true,
        follow: true,
        googleBot: {
          index: true,
          follow: true,
          'max-image-preview': 'large',
          'max-snippet': -1,
          'max-video-preview': -1,
        },
      },
    openGraph: {
      type: 'website',
      siteName: SITE_NAME,
      title: DEFAULT_SITE_METADATA.title,
      description: DEFAULT_SITE_METADATA.description,
      locale: 'en_US',
      images: ['/opengraph-image'],
    },
    twitter: {
      card: 'summary_large_image',
      title: DEFAULT_SITE_METADATA.title,
      description: DEFAULT_SITE_METADATA.description,
      images: ['/twitter-image'],
    },
    icons: {
        icon: '/favicon.svg',
        shortcut: '/favicon.svg',
        apple: '/favicon.svg',
    },
}

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <head>
        <link rel="preconnect" href="https://ethereum-sepolia-rpc.publicnode.com" crossOrigin="anonymous" />
      </head>
      <body className="flex flex-col min-h-screen bg-[#262B2D]">
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: siteStructuredData }}
        />
        <FontAwesomeConfig />
        {children}
      </body>
    </html>
  )
}

// PropTypes
RootLayout.propTypes = {
  children: PropTypes.node.isRequired
}
