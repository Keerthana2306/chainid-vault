export interface DeploymentMetadata {
  chainId: number
  address: string
  deployBlockNumber?: number
  deployBlock?: number
  accounts?: { label: string; address: string }[]
}
