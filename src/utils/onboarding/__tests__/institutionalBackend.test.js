/**
 * @jest-environment node
 */

import {
  resolveInstitutionalBackendUrl,
  hasInstitutionalBackend,
  clearBackendCache,
  denyInstitutionalBackend,
  restoreInstitutionalBackend,
  invalidateInstitutionalBackend,
  INSTITUTIONAL_BACKEND_CACHE_TTL_MS,
} from '../institutionalBackend'
import { getContractInstance } from '@/app/api/contract/utils/contractInstance'

jest.mock('@/app/api/contract/utils/contractInstance', () => ({
  __esModule: true,
  getContractInstance: jest.fn(),
}))

jest.mock('@/utils/dev/logger', () => ({
  __esModule: true,
  default: {
    info: jest.fn(),
    error: jest.fn(),
    log: jest.fn(),
    warn: jest.fn(),
    moduleLoaded: jest.fn(),
  },
}))

describe('institutionalBackend', () => {
  const mockContract = {
    getSchacHomeOrganizationBackend: jest.fn(),
  }

  beforeEach(() => {
    clearBackendCache()
    getContractInstance.mockResolvedValue(mockContract)
    mockContract.getSchacHomeOrganizationBackend.mockReset()
  })

  afterEach(() => {
    jest.useRealTimers()
  })

  test('returns null when institutionId is missing', async () => {
    await expect(resolveInstitutionalBackendUrl(null)).resolves.toBeNull()
    await expect(resolveInstitutionalBackendUrl('')).resolves.toBeNull()
  })

  test('resolves exact match and normalizes trailing slash', async () => {
    mockContract.getSchacHomeOrganizationBackend.mockResolvedValueOnce('https://backend.uned.es/')

    const resolved = await resolveInstitutionalBackendUrl('uned.es')
    expect(resolved).toBe('https://backend.uned.es')
    await expect(hasInstitutionalBackend('uned.es')).resolves.toBe(true)
  })

  test('collapses subdomains to the registrable institution domain for lookup', async () => {
    mockContract.getSchacHomeOrganizationBackend
      .mockResolvedValue('')

    const resolved = await resolveInstitutionalBackendUrl('dept.university.ac.uk')
    expect(resolved).toBeNull()
    expect(mockContract.getSchacHomeOrganizationBackend).toHaveBeenCalledTimes(1)
    expect(mockContract.getSchacHomeOrganizationBackend).toHaveBeenCalledWith('university.ac.uk')
    expect(mockContract.getSchacHomeOrganizationBackend).not.toHaveBeenCalledWith('ac.uk')
  })

  test('distinguishes an RPC outage from an absent backend', async () => {
    mockContract.getSchacHomeOrganizationBackend.mockRejectedValueOnce(new Error('fail'))
    await expect(resolveInstitutionalBackendUrl('uned.es')).rejects.toMatchObject({
      status: 503, code: 'INSTITUTION_REGISTRY_UNAVAILABLE',
    })
  })

  test('retries one transient timeout and never caches a failed lookup as an absent backend', async () => {
    const timeout = Object.assign(new Error('request timeout'), { code: 'TIMEOUT' })
    mockContract.getSchacHomeOrganizationBackend.mockRejectedValueOnce(timeout)
      .mockRejectedValueOnce(timeout).mockResolvedValueOnce('https://gateway.pucv.cl')
    await expect(resolveInstitutionalBackendUrl('pucv.cl')).rejects.toMatchObject({ status: 503 })
    expect(mockContract.getSchacHomeOrganizationBackend).toHaveBeenCalledTimes(2)
    await expect(resolveInstitutionalBackendUrl('pucv.cl')).resolves.toBe('https://gateway.pucv.cl')
  })

  test('uses cache until the TTL and observes an on-chain backend change afterwards', async () => {
    jest.useFakeTimers()
    jest.setSystemTime(new Date('2026-01-01T00:00:00.000Z'))
    mockContract.getSchacHomeOrganizationBackend.mockResolvedValueOnce('https://backend.uned.es')

    const first = await resolveInstitutionalBackendUrl('uned.es')
    mockContract.getSchacHomeOrganizationBackend.mockResolvedValueOnce('https://changed.example')
    const second = await resolveInstitutionalBackendUrl('uned.es')
    jest.advanceTimersByTime(INSTITUTIONAL_BACKEND_CACHE_TTL_MS + 1)
    const refreshed = await resolveInstitutionalBackendUrl('uned.es')

    expect(first).toBe('https://backend.uned.es')
    expect(second).toBe('https://backend.uned.es')
    expect(refreshed).toBe('https://changed.example')
    expect(mockContract.getSchacHomeOrganizationBackend).toHaveBeenCalledTimes(2)
  })

  test('invalidates a resolved backend immediately after a registry update event', async () => {
    mockContract.getSchacHomeOrganizationBackend
      .mockResolvedValueOnce('https://old-backend.example')
      .mockResolvedValueOnce('https://new-backend.example')

    await expect(resolveInstitutionalBackendUrl('uned.es')).resolves.toBe('https://old-backend.example')
    await invalidateInstitutionalBackend('uned.es')
    await expect(resolveInstitutionalBackendUrl('uned.es')).resolves.toBe('https://new-backend.example')

    expect(mockContract.getSchacHomeOrganizationBackend).toHaveBeenCalledTimes(2)
  })

  test('does not resolve a backend under emergency denylist until restored', async () => {
    mockContract.getSchacHomeOrganizationBackend.mockResolvedValue('https://backend.uned.es')

    await denyInstitutionalBackend('uned.es', { ttlSeconds: 60 })
    await expect(resolveInstitutionalBackendUrl('uned.es')).resolves.toBeNull()
    expect(mockContract.getSchacHomeOrganizationBackend).not.toHaveBeenCalled()

    await restoreInstitutionalBackend('uned.es')
    await expect(resolveInstitutionalBackendUrl('uned.es')).resolves.toBe('https://backend.uned.es')
  })

  test('keeps the sensitive backend resolution TTL at one minute or less', () => {
    expect(INSTITUTIONAL_BACKEND_CACHE_TTL_MS).toBeLessThanOrEqual(60_000)
  })
})
