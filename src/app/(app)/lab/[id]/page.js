import PropTypes from 'prop-types'
import LabDetail from '@/components/lab/LabDetail'
import { createPageMetadata } from '@/constants/seoMetadata'
import { getPublicListedLabById } from '@/server/market/publicMarketLabSeo'

const cleanDescription = (value) => String(value || '')
  .replace(/<[^>]*>/g, ' ')
  .replace(/\s+/g, ' ')
  .trim()
  .slice(0, 300)

export async function generateMetadata({ params }) {
  const { id } = await params
  const path = `/lab/${encodeURIComponent(String(id))}`
  if (!/^\d+$/.test(String(id))) {
    return {
      title: 'Remote laboratory | DecentraLabs Marketplace',
      robots: { index: false, follow: true },
      alternates: { canonical: path },
    }
  }

  try {
    const lab = await getPublicListedLabById(id)
    if (!lab) {
      return {
        title: `Remote laboratory | DecentraLabs Marketplace`,
        robots: { index: false, follow: true },
        alternates: { canonical: path },
      }
    }

    const name = cleanDescription(lab.name).slice(0, 120) || 'Remote laboratory'
    const description = cleanDescription(lab.description)
      || `Explore ${name} and its access information in the DecentraLabs Marketplace.`

    return createPageMetadata({
      title: name,
      description,
      path,
    })
  } catch {
    return {
      title: 'Remote laboratory | DecentraLabs Marketplace',
      robots: { index: false, follow: true },
      alternates: { canonical: path },
    }
  }
}

export default async function LabDetailWrapper({ params }) {
  const { id } = await params;
  return <LabDetail id={id} />
}

// PropTypes
LabDetailWrapper.propTypes = {
  params: PropTypes.shape({
    id: PropTypes.string.isRequired
  }).isRequired
}
