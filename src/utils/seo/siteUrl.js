const PRODUCTION_SITE_URL = 'https://decentralabs-marketplace.app'

const normalizeOrigin = (value) => {
  try {
    const url = new URL(value)
    if (!['http:', 'https:'].includes(url.protocol)) return null
    return url.origin
  } catch {
    return null
  }
}

export function getPublicSiteUrl() {
  const vercelUrl = String(process.env.VERCEL_URL || '').trim()
  if (process.env.VERCEL_ENV === 'preview' && vercelUrl) {
    return normalizeOrigin(`https://${vercelUrl}`) || PRODUCTION_SITE_URL
  }

  const configuredUrl = String(
    process.env.NEXT_PUBLIC_BASE_URL || process.env.MARKETPLACE_BASE_URL || '',
  ).trim()
  const configuredOrigin = normalizeOrigin(configuredUrl)
  const configuredIsLocal = configuredOrigin
    && ['localhost', '127.0.0.1'].includes(new URL(configuredOrigin).hostname)

  if (configuredOrigin && !(process.env.NODE_ENV === 'production' && configuredIsLocal)) {
    return configuredOrigin
  }

  if (process.env.NODE_ENV === 'production' || process.env.VERCEL_ENV === 'production') {
    return PRODUCTION_SITE_URL
  }

  if (vercelUrl) return normalizeOrigin(`https://${vercelUrl}`) || PRODUCTION_SITE_URL
  return 'http://localhost:3000'
}

export const isPreviewDeployment = () => process.env.VERCEL_ENV === 'preview'
