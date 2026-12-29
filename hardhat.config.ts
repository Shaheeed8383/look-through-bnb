import { fileURLToPath } from 'node:url';

import fhevmPlugin from '@fhevm/hardhat-plugin-v3';
import hardhatToolboxViemPlugin from '@nomicfoundation/hardhat-toolbox-viem';
import { configVariable, defineConfig } from 'hardhat/config';

export default defineConfig({
  plugins: [hardhatToolboxViemPlugin, fhevmPlugin],
  solidity: {
    version: '0.8.27',
    // The compiler comes from npm, so building needs no separate download.
    path: fileURLToPath(new URL('./node_modules/solc/soljson.js', import.meta.url)),
    settings: { evmVersion: 'cancun', optimizer: { enabled: true, runs: 200 }, viaIR: true },
  },
  networks: {
    hardhatMainnet: { type: 'edr-simulated', chainType: 'l1' },
    localhost: { type: 'http', chainType: 'l1', chainId: 31337, url: 'http://127.0.0.1:8545' },
    bscTestnet: {
      type: 'http',
      chainType: 'l1',
      chainId: 97,
      url: process.env.BSC_TESTNET_RPC_URL ?? 'https://bsc-testnet-rpc.publicnode.com',
      accounts: [configVariable('BSC_TESTNET_PRIVATE_KEY')],
    },
  },
});
