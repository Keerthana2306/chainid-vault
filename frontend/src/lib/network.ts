import deploymentConfig from '../contract/deployment.json'
import type { DeploymentMetadata } from '../contract/deploymentTypes'
import type { Contract } from 'ethers'
import { resolveNetworkConfiguration } from './networkConfig'

interface DeploymentConfig extends DeploymentMetadata {
  abi: ConstructorParameters<typeof Contract>[1]
}

const deploymentData = deploymentConfig as DeploymentConfig
const network = resolveNetworkConfiguration({
  selectedNetwork: import.meta.env.VITE_NETWORK,
  deploymentChainId: deploymentData.chainId,
  configuredRpcUrls: import.meta.env.VITE_RPC_URLS,
  configuredRpcUrl: import.meta.env.VITE_RPC_URL,
})

export const isLocal = network.isLocal
export const chainId = network.chainId
export const chainName = network.chainName
export const rpcUrls = network.rpcUrls
export const rpcUrl = rpcUrls[0]
export const explorerUrl = isLocal ? null : 'https://sepolia.etherscan.io'
export const deployment = {
  address: deploymentData.address,
  abi: deploymentData.abi,
  deployBlock: deploymentData.deployBlockNumber ?? deploymentData.deployBlock ?? 0,
  accounts: deploymentData.accounts ?? [],
}

export function transactionExplorerUrl(hash: string): string | null {
  return explorerUrl ? `${explorerUrl}/tx/${hash}` : null
}

export function addressExplorerUrl(address: string): string | null {
  return explorerUrl ? `${explorerUrl}/address/${address}` : null
}

export function tokenExplorerUrl(tokenId: string): string | null {
  return explorerUrl
    ? `${explorerUrl}/token/${deployment.address}?a=${encodeURIComponent(tokenId)}`
    : null
}
