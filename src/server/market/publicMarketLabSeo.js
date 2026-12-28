import { getMarketCatalogueSnapshot } from '@/server/market/getMarketCatalogueSnapshot'

const PAGE_SIZE = 100

export async function getPublicListedLabs({ maxResults = 50_000, targetId } = {}) {
  const labs = []
  const normalizedTargetId = targetId === undefined ? null : String(targetId)
  let cursor = 0

  while (labs.length < maxResults) {
    const page = await getMarketCatalogueSnapshot({
      includeUnlisted: false,
      cursor,
      limit: PAGE_SIZE,
    })

    if (page?.catalogueStatus === 'unavailable') return normalizedTargetId ? null : labs

    const pageLabs = Array.isArray(page?.labs) ? page.labs : []
    if (normalizedTargetId !== null) {
      const match = pageLabs.find((lab) => String(lab?.id ?? '') === normalizedTargetId)
      if (match) return match
    } else {
      labs.push(...pageLabs.slice(0, maxResults - labs.length))
    }

    if (!page?.nextCursor) break
    const nextCursor = Number(page.nextCursor)
    if (!Number.isSafeInteger(nextCursor) || nextCursor <= cursor) break
    cursor = nextCursor
  }

  return normalizedTargetId ? null : labs
}

export const getPublicListedLabById = (id) => getPublicListedLabs({ targetId: id })
