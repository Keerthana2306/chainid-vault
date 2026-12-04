export interface NetworkConfigurationInput {
  selectedNetwork?: string
  deploymentChainId: number
  configuredRpcUrls?: string
  configuredRpcUrl?: string
}

export interface NetworkConfiguration {
  isLocal: boolean
  chainId: number
  chainName: string
  rpcUrls: string[]
}

export function resolveNetworkConfiguration(
  input: NetworkConfigurationInput,
): NetworkConfiguration {
  const selectedNetwork = input.selectedNetwork ?? 'local'
  if (selectedNetwork !== 'local' && selectedNetwork !== 'sepolia') {
    throw new Error('VITE_NETWORK must be either "local" or "sepolia".')
  }

  const isLocal = selectedNetwork === 'local'
  const chainId = isLocal ? 31337 : 11155111
  const chainName = isLocal ? 'Hardhat Local' : 'Sepolia'
  if (input.deploymentChainId !== chainId) {
    throw new Error(
      `The selected ${chainName} network does not match the deployment JSON chain ID ${input.deploymentChainId}. Run npm run sync-deployment.`,
    )
  }

  const configuredRpcUrls = input.configuredRpcUrls
    ?.split(',')
    .map((url) => url.trim())
    .filter(Boolean)
  const defaultRpcUrls = isLocal
    ? ['http://127.0.0.1:8545']
    : ['https://ethereum-sepolia-rpc.publicnode.com', 'https://1rpc.io/sepolia']
  const rpcUrls = configuredRpcUrls?.length
    ? configuredRpcUrls
    : input.configuredRpcUrl
      ? [input.configuredRpcUrl]
      : defaultRpcUrls

  return { isLocal, chainId, chainName, rpcUrls }
}
