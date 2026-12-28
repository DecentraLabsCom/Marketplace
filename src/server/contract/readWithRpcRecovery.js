import { getContractInstance } from '@/app/api/contract/utils/contractInstance'
import { evictExhaustedProvider } from '@/app/api/contract/utils/getProvider'

// Only for idempotent registry and catalogue reads. Do not retry a contract
// rejection, a missing registration or any operation that creates state.
export async function readWithRpcRecovery(contract, read) {
  try {
    return await read(contract)
  } catch (error) {
    if (error?.message === 'no runners?!') {
      evictExhaustedProvider(contract.runner)
    } else if (error?.code !== 'TIMEOUT') {
      throw error
    }
    await new Promise(resolve => setTimeout(resolve, 350))
    return read(await getContractInstance())
  }
}
