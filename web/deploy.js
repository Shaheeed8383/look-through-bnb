import { createPublicClient, formatEther, http } from 'viem';
import { bscTestnet as zama } from '@fhevm/sdk/chains';

import { dollarAbi, dollarCode, lookThroughAbi, lookThroughCode } from './abi.js';
import { chainOf, connectWallet, FAUCET, json, plain, PUBLIC, save, saved } from './net.js';

const $ = (id) => document.getElementById(id);
let net, chain, publicClient, wallet, busy = false;
let made = {};
const out = {};

async function put(key, abi, bytecode, args) {
  const hash = await wallet.walletClient.deployContract({ abi, bytecode, args, account: wallet.account, chain });
  const r = await publicClient.waitForTransactionReceipt({ hash, confirmations: chain.id === 31337 ? 1 : 2 });
  if (r.status !== 'success') throw new Error('The transaction failed: ' + hash);
  made[key] = r.contractAddress;
  made.transactions = { ...made.transactions, [key]: hash };
  save({ ...net, ...made });
  return `Done: ${r.contractAddress}`;
}
const STEPS = [
  {
    id: 'connect', title: 'Connect a wallet', text: 'It needs a little test BNB for fees.', button: 'Connect', ready: () => !wallet, done: () => !!wallet,
    run: async () => {
      const w = await connectWallet(chain);
      if (chain.id === 97 && !(await publicClient.getCode({ address: zama.fhevm.contracts.acl.address }))) throw new Error("Zama's contracts were not found on this network.");
      const balance = await publicClient.getBalance({ address: w.account });
      if (balance === 0n) throw new Error('insufficient funds');
      wallet = w;
      return `Connected: ${w.account.slice(0, 6)}…${w.account.slice(-4)}, with ${Number(formatEther(balance)).toFixed(4)} test BNB.`;
    },
  },
  { id: 'dollar', title: 'Create the test dollar', text: 'Worthless, encrypted test money.', button: 'Create', ready: () => wallet && !made.testDollar, done: () => !!made.testDollar, run: () => put('testDollar', dollarAbi, dollarCode, []) },
  { id: 'main', title: 'Create Look-Through', text: 'The public sandbox, where one wallet can play every role.', button: 'Create', ready: () => made.testDollar && wallet && !made.lookThrough, done: () => !!made.lookThrough, run: () => put('lookThrough', lookThroughAbi, lookThroughCode, [made.testDollar, true]) },
];
function draw() {
  $('steps').innerHTML = STEPS.map((s, i) => `<li id="s-${s.id}" class="${s.done() ? 'done' : ''}"><b>${i + 1}</b><div><h3>${s.title}</h3><p>${s.text}</p></div><button${busy || !s.ready() ? ' disabled' : ''}>${s.button}</button><p class="out" role="status">${out[s.id] ?? ''}</p></li>`).join('');
  STEPS.forEach((s) => ($('s-' + s.id).querySelector('button').onclick = () => act(s)));
  $('after').hidden = !made.lookThrough;
  $('json').value = JSON.stringify({ ...net, ...made }, null, 2);
}
async function act(s) {
  if (busy) return;
  busy = true;
  out[s.id] = 'Working. Check your wallet if it asks for a signature.';
  draw();
  try { out[s.id] = await s.run(); } catch (e) { console.error(e); out[s.id] = `<span class="err">${plain(e)}</span>`; }
  busy = false;
  draw();
}

const live = await json('deployment.json');
const local = await json('network.json'); // only written by the local rehearsal
net = local?.chainId === 31337 ? local : PUBLIC;
if (live?.lookThrough) $('top').innerHTML = 'This project is already on the test network. <a href="live.html">Run it live</a>.';
else {
  chain = chainOf(net);
  publicClient = createPublicClient({ chain, transport: http(net.rpcUrl) });
  const before = saved();
  if (before?.chainId === net.chainId) {
    made = { testDollar: before.testDollar, lookThrough: before.lookThrough, transactions: before.transactions };
    $('top').textContent = 'You already did this in this browser.';
  }
  if (net === PUBLIC) $('top').insertAdjacentHTML('beforeend', `<span class="hint">No test BNB yet? <a href="${FAUCET}" target="_blank" rel="noopener">BNB Chain's faucet</a> gives it free, to wallets that hold at least 0.002 real BNB.</span>`);
  draw();
}
