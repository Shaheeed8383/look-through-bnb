// Puts the sandbox on BNB test network, runs the worked example for real, and records the proof.
//   npx hardhat run scripts/deploy.ts --network bscTestnet
// Your key stays in Hardhat's encrypted store on this computer. This script never prints it.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';

import { createFhevmClient, hasFhevmRuntimeConfig, setFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet as zamaBscTestnet } from '@fhevm/sdk/chains';
import { network } from 'hardhat';
import { formatEther, parseEther } from 'viem';

// @ts-ignore plain JS module
import { example } from '../lib/example.js';
// @ts-ignore plain JS module
import { breakIn, computeAll, flaggedPeople, prepareSetup, publicAnswer, send } from '../lib/live.js';

const connection: any = await network.create();
const { viem } = connection;
const publicClient = await viem.getPublicClient();
const [walletClient] = await viem.getWalletClients();
const me = walletClient.account.address;
const chainId = await publicClient.getChainId();
const local = chainId === 31337;

if (!local && chainId !== 97) throw new Error(`Stopped: this is chain ${chainId}. This script only works on BNB test network (97).`);
if (!local) {
  const balance = await publicClient.getBalance({ address: me });
  if (!(await publicClient.getCode({ address: zamaBscTestnet.fhevm.contracts.acl.address }))) throw new Error("Stopped: Zama's contracts were not found on this network.");
  if (balance < parseEther('0.01')) throw new Error(`Stopped: wallet ${me} has ${formatEther(balance)} test BNB. Add at least 0.01 from a BNB test faucet.`);
  console.log(`Wallet ${me}\nBalance ${formatEther(balance)} test BNB\nNetwork BNB test network (97), no real money`);
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const typed = await rl.question('This puts two contracts and one example case on a public network. Type DEPLOY to continue: ');
  rl.close();
  if (typed.trim() !== 'DEPLOY') {
    console.log('Stopped. Nothing was sent.');
    process.exit(0);
  }
}

if (!hasFhevmRuntimeConfig()) setFhevmRuntimeConfig({ singleThread: true, wasmAssetLoadMode: 'embedded-base64' });
const fhevm: any = local ? connection.fhevm.client : createFhevmClient({ publicClient, chain: zamaBscTestnet });
const clients = { publicClient, walletClient };

console.log('Deploying test dollars and Look-Through...');
const dollar = await viem.deployContract('TestDollar', [], { confirmations: local ? 1 : 2 });
const lt = await viem.deployContract('LookThrough', [dollar.address, true], { confirmations: local ? 1 : 2 });
const site: Record<string, unknown> = {
  chainId,
  rpcUrl: local ? 'http://127.0.0.1:8545' : 'https://bsc-testnet-rpc.publicnode.com',
  explorer: local ? '' : 'https://testnet.bscscan.com',
  lookThrough: lt.address,
  testDollar: dollar.address,
  ...(local ? { localZama: fhevm.chain } : {}),
};
const save = () => {
  mkdirSync('site', { recursive: true });
  writeFileSync('site/deployment.json', JSON.stringify(site, null, 2) + '\n');
};
save(); // saved first, so the addresses survive if a later step fails
console.log(`Test dollars  ${dollar.address}\nLook-Through  ${lt.address}`);

const rows: [string, string][] = [];
const base = { publicClient, fhevm, abi: lt.abi, address: lt.address };
const step = async (what: string, address: string, abi: any, functionName: string, args: unknown[]) => {
  console.log(what + '...');
  const { hash } = await send(clients, { address, abi, functionName, args });
  rows.push([what, hash]);
};

await step('Get test dollars', dollar.address, dollar.abi, 'faucetFor', [lt.address, 1000n]);
const { calls, caseId } = await prepareSetup({ ...base, user: me, registers: example(), limitBps: 2500, rule: 0, amount: 500 });
await step('File three encrypted registers and lock the money', lt.address, lt.abi, 'multicall', [calls]);
console.log('Add up the hidden stakes...');
const done = await computeAll(clients, { ...base, caseId, onTx: (h: string) => rows.push(['Add up the hidden stakes', h]) });
console.log('Waiting for Zama to sign the answer...');
const { cleared, proof } = await publicAnswer({ fhevm, handle: done.cleared });
if (cleared) throw new Error('WRONG RESULT: the example must not pass. Do not submit this.');
await step('Check the signed answer and return the money', lt.address, lt.abi, 'settle', [caseId, cleared, proof]);
const people = await flaggedPeople({ ...base, caseId, signerAddress: me, signer: walletClient });
if (people.length !== 1 || people[0][0] !== 777 || people[0][1] !== 270_000_000_000n) throw new Error('WRONG RESULT: expected Mr X at exactly 27%.');
const companies = await lt.read.involvedCompanies([caseId]);
const line = await lt.read.registerLine([companies[1], 1n, 0n]);
const refused = await breakIn({ fhevm, address: lt.address, handle: line.stake });

site.featuredCase = Number(caseId);
save();
const link = (kind: string, v: string) => (site.explorer ? `[\`${v}\`](${site.explorer}/${kind}/${v})` : `\`${v}\``);
mkdirSync('docs', { recursive: true });
writeFileSync(
  local ? 'docs/EVIDENCE.local.md' : 'docs/EVIDENCE.md',
  `# Proof from ${local ? 'a LOCAL test run (not a public network)' : 'BNB test network'}

Written by \`scripts/deploy.ts\` on ${new Date().toISOString()}.

| Contract | Address |
|---|---|
| LookThrough (sandbox) | ${link('address', lt.address)} |
| TestDollar | ${link('address', dollar.address)} |

Case ${caseId}: does anyone hold 25% or more of Northgate Foods?

| Step | Transaction |
|---|---|
${rows.map(([a, b]) => `| ${a} | ${link('tx', b)} |`).join('\n')}

- Public answer: **not cleared**.
- Opened by the regulator: person 777 (Mr X) at exactly **27%**, and nobody else.
- A new stranger wallet, \`${refused.stranger}\`, asked for Mr X's stake in Alder and was **refused**.
`,
);
console.log(`\nAll checks passed. Mr X was found at 27%, and a stranger was refused.\nSaved site/deployment.json and the proof in docs/.`);
