import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveNetworkConfiguration } from '../src/lib/networkConfig.ts'

test('local network uses localhost deployment and RPC defaults', () => {
  assert.deepEqual(resolveNetworkConfiguration({
    selectedNetwork: 'local',
    deploymentChainId: 31337,
  }), {
    isLocal: true,
    chainId: 31337,
    chainName: 'Hardhat Local',
    rpcUrls: ['http://127.0.0.1:8545'],
  })
})

test('Sepolia network preserves Sepolia RPC configuration and accepts overrides', () => {
  assert.deepEqual(resolveNetworkConfiguration({
    selectedNetwork: 'sepolia',
    deploymentChainId: 11155111,
    configuredRpcUrls: 'https://rpc-one.example, https://rpc-two.example',
  }), {
    isLocal: false,
    chainId: 11155111,
    chainName: 'Sepolia',
    rpcUrls: ['https://rpc-one.example', 'https://rpc-two.example'],
  })
})

test('network selection rejects the wrong deployment chain', () => {
  assert.throws(() => resolveNetworkConfiguration({
    selectedNetwork: 'sepolia',
    deploymentChainId: 31337,
  }), /does not match the deployment JSON chain ID/)
})
