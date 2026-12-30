import { createPublicClient, createWalletClient, custom, defineChain, http } from 'viem';
import { bscTestnet } from 'viem/chains';
import { createFhevmClient, setFhevmRuntimeConfig } from '@fhevm/sdk/viem';
import { bscTestnet as zamaBscTestnet } from '@fhevm/sdk/chains';

import { COUNTRIES, COUNTING } from '../lib/countries.js';
import { example, PEOPLE } from '../lib/example.js';
import { breakIn, computeAll, flaggedPeople, prepareSetup, publicAnswer, send } from '../lib/live.js';
import { dollarAbi, lookThroughAbi as abi } from './abi.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pct = (t) => (Number(t) / 1e10).toLocaleString('en-IN', { maximumFractionDigits: 4 }) + '%';
const STATUS = ['', 'Waiting for the calculation', 'Calculated, money not moved yet', 'Cleared: money released', 'Not cleared: money returned'];
const FAUCET = 'https://www.bnbchain.org/en/testnet-faucet';

let config, publicClient, walletClient, fhevm, chain, base;
let user, caseId, answer, balanceReady = false, busy = false;
const outputs = {};

const tx = (hash) => (config.explorer ? `<a href="${config.explorer}/tx/${hash}" target="_blank" rel="noopener">See the transaction</a>` : `Transaction ${hash.slice(0, 10)}…`);

function plain(e) {
  const m = String(e?.shortMessage ?? e?.message ?? e);
  if (/denied|rejected/i.test(m)) return 'You cancelled the signature. Nothing was sent. You can try again.';
  if (/insufficient funds|exceeds the balance/i.test(m)) return `This wallet has no test BNB for the network fee. <a href="${FAUCET}" target="_blank" rel="noopener">Get free test BNB</a>, then try again.`;
  if (/NotAllowed/.test(m)) return 'Someone else set up a case at the same moment. Press the button again.';
  return esc(m.slice(0, 260));
}

const STEPS = [
  { id: 'connect', title: 'Connect a wallet', text: 'Use a new wallet with only test BNB in it.', button: 'Connect', ready: () => !user, done: () => !!user, run: connect },
  { id: 'money', title: 'Get 1,000 test dollars', text: 'Worthless, encrypted test money.', button: 'Get test dollars', ready: () => user && !caseId, done: () => balanceReady || !!caseId, run: money },
  {
    id: 'setup', title: 'Encrypt three registers and lock 500 test dollars', text: 'Encryption happens in your browser, before anything is sent. It can take up to a minute.',
    extra: '<fieldset class="choice"><label><input type="radio" name="who" value="hidden" checked> Mr X hides behind both companies</label><label><input type="radio" name="who" value="clean"> Mr X is behind Alder only</label></fieldset><div class="law"><label for="law">Whose law?</label><select id="law">' + Object.entries(COUNTRIES).map(([k, c]) => `<option value="${k}">${c.name}: ${c.inclusive ? c.limitBps / 100 + '% or more' : 'over ' + c.limitBps / 100 + '%'}</option>`).join('') + '</select></div>',
    button: 'Encrypt and lock', ready: () => balanceReady && !caseId, done: () => !!caseId, run: setup,
  },
  { id: 'compute', title: 'Add up the hidden stakes', text: 'The contract multiplies and adds numbers it cannot read.', button: 'Calculate', ready: (k) => k?.status === 1, done: (k) => k?.status > 1, run: compute },
  { id: 'settle', title: 'Get the answer and move the money', text: 'Zama signs one public yes or no. The contract checks that signature.', button: 'Settle', ready: (k) => k?.status === 2, done: (k) => k?.status > 2, run: settle },
  { id: 'regulator', title: 'Open it as the regulator', text: 'Only a person who reaches the limit can be opened. This signature is free.', button: 'Open', ready: (k) => k?.status > 1, done: () => !!outputs.regulatorOk, run: regulator },
  { id: 'stranger', title: "Try to break in as a stranger", text: "A brand-new wallet asks for Mr X's share of Alder Holdings.", button: 'Try to break in', ready: (k) => k?.status > 1, done: () => !!outputs.strangerOk, run: stranger },
];

const readCase = (id) => publicClient.readContract({ ...base, functionName: 'getCase', args: [BigInt(id)] });
const clients = () => ({ publicClient, walletClient });

async function draw() {
  const k = caseId ? await readCase(caseId) : null;
  for (const [i, s] of STEPS.entries()) {
    let li = $('s-' + s.id);
    if (!li) {
      $('steps').insertAdjacentHTML('beforeend', `<li id="s-${s.id}"><b>${i + 1}</b><div><h3>${s.title}</h3><p>${s.text}</p>${s.extra ?? ''}</div><button>${s.button}</button><p class="out" role="status"></p></li>`);
      li = $('s-' + s.id);
      li.querySelector('button').onclick = () => act(s);
    }
    li.className = s.done(k) ? 'done' : '';
    li.querySelector('button').disabled = busy || !s.ready(k);
    li.querySelectorAll('input,select').forEach((x) => (x.disabled = busy || !!caseId));
    li.querySelector('.out').innerHTML = outputs[s.id] ?? '';
  }
}

async function act(s) {
  if (busy) return;
  busy = true;
  outputs[s.id] = 'Working. Check your wallet if it asks for a signature.';
  await draw();
  try {
    outputs[s.id] = await s.run();
  } catch (e) {
    console.error(e);
    outputs[s.id] = `<span class="err">${plain(e)}</span>`;
  }
  busy = false;
  await draw();
}

async function connect() {
  if (!window.ethereum) throw new Error('No wallet found. Install a browser wallet such as MetaMask, or open this page inside your wallet app.');
  const [account] = await window.ethereum.request({ method: 'eth_requestAccounts' });
  walletClient = createWalletClient({ account, chain, transport: custom(window.ethereum) });
  if ((await walletClient.getChainId()) !== chain.id) {
    try { await walletClient.switchChain({ id: chain.id }); } catch (e) {
      if (/denied|rejected/i.test(String(e?.message))) throw e;
      await walletClient.addChain({ chain });
      await walletClient.switchChain({ id: chain.id });
    }
  }
  user = account;
  window.ethereum.on?.('accountsChanged', () => location.reload());
  window.ethereum.on?.('chainChanged', () => location.reload());
  // Pick up a case this wallet started before a reload.
  const saved = Number(new URLSearchParams(location.search).get('case'));
  if (saved) { const k = await readCase(saved); if (k.investor.toLowerCase() === user.toLowerCase()) caseId = BigInt(saved); }
  return `Connected: ${user.slice(0, 6)}…${user.slice(-4)}`;
}

async function money() {
  const { hash } = await send(clients(), { address: config.testDollar, abi: dollarAbi, functionName: 'faucetFor', args: [config.lookThrough, 1000n] });
  balanceReady = true;
  return `You have 1,000 test dollars. ${tx(hash)}`;
}

async function setup() {
  const registers = example();
  const hidden = document.querySelector('input[name=who]:checked').value === 'hidden';
  if (!hidden) registers[3].lines[0].person = 16;
  const law = COUNTRIES[$('law').value];
  const { calls, caseId: id } = await prepareSetup({ ...base, publicClient, fhevm, user, registers, limitBps: law.limitBps, rule: law.rule, inclusive: law.inclusive, amount: 500 });
  const { hash } = await send(clients(), { ...base, functionName: 'multicall', args: [calls] });
  caseId = id;
  history.replaceState(null, '', '?case=' + id);
  return `Case ${id} is open and 500 test dollars are locked. ${tx(hash)}`;
}

async function compute() {
  const txs = [];
  await computeAll(clients(), { ...base, caseId, onTx: (h) => txs.push(h) });
  return `Done, still encrypted. ${txs.map(tx).join(' ')}`;
}

async function settle() {
  const k = await readCase(caseId);
  answer = await publicAnswer({ fhevm, handle: k.cleared });
  const { hash } = await send(clients(), { ...base, functionName: 'settle', args: [caseId, answer.cleared, answer.proof] });
  return `<b>${answer.cleared ? 'Cleared. The money went to Northgate Foods.' : 'Not cleared. The money came back to the investor.'}</b> ${tx(hash)}`;
}

async function regulator() {
  const people = await flaggedPeople({ ...base, publicClient, fhevm, caseId, signerAddress: user, signer: walletClient });
  outputs.regulatorOk = true;
  return people.length ? people.map(([id, t]) => `<b>${esc(PEOPLE[id] ?? 'Person ' + id)} holds ${pct(t)}.</b>`).join(' ') + ' Nobody else can be opened.' : '<b>Nobody reaches the limit</b>, so there is nothing to open.';
}

async function tryBreakIn(id) {
  // The second company in a case is Alder; its first line is Mr X.
  const companies = await publicClient.readContract({ ...base, functionName: 'involvedCompanies', args: [BigInt(id)] });
  const company = companies[1] ?? companies[0];
  const version = await publicClient.readContract({ ...base, functionName: 'caseVersion', args: [BigInt(id), company] });
  const line = await publicClient.readContract({ ...base, functionName: 'registerLine', args: [company, version, 0n] });
  const r = await breakIn({ fhevm, address: base.address, handle: line.stake });
  return `<b>Refused.</b> Stranger ${r.stranger.slice(0, 6)}…${r.stranger.slice(-4)} is not allowed to open it. All anyone can see is this locked reference: ${line.stake.slice(0, 22)}…`;
}

async function stranger() {
  const text = await tryBreakIn(caseId);
  outputs.strangerOk = true;
  return text;
}

async function showFinished(id) {
  const k = await readCase(id);
  if (!k.status) return;
  const target = await publicClient.readContract({ ...base, functionName: 'companies', args: [k.target] });
  const size = await publicClient.readContract({ ...base, functionName: 'caseSize', args: [BigInt(id)] });
  $('facts').innerHTML =
    `<p class="big">${STATUS[k.status]}</p>` +
    `<p>Case ${Number(id)}: does anyone hold ${k.inclusive ? '' : 'more than '}${k.limitBps / 100}% ${k.inclusive ? 'or more ' : ''}of ${esc(target[0])}? ${COUNTING[k.rule]}</p>` +
    `<p>${size[0]} register lines were checked. No name, percentage or amount was published.</p>` +
    (config.explorer ? `<p><a href="${config.explorer}/address/${config.lookThrough}" target="_blank" rel="noopener">See the contract</a></p>` : '');
  $('finished').hidden = false;
  $('peek').disabled = k.status < 2;
  $('peek').onclick = async () => {
    $('peek').disabled = true;
    $('peekOut').textContent = 'Trying with a brand-new wallet…';
    try { $('peekOut').innerHTML = await tryBreakIn(id); } catch (e) { $('peekOut').innerHTML = `<span class="err">${plain(e)}</span>`; }
    $('peek').disabled = false;
  };
}

async function start() {
  const res = await fetch('deployment.json', { cache: 'no-store' }).catch(() => null);
  config = res?.ok ? await res.json().catch(() => null) : null;
  if (!config?.lookThrough) {
    $('top').innerHTML = '<span class="err">The contract is not on the test network yet.</span> Use the <a href="index.html">demo</a> for now.';
    return;
  }
  setFhevmRuntimeConfig({ singleThread: true, wasmAssetLoadMode: 'embedded-base64' });
  const local = config.chainId === 31337;
  chain = local
    ? defineChain({ id: 31337, name: 'Local test', nativeCurrency: { name: 'Test', symbol: 'T', decimals: 18 }, rpcUrls: { default: { http: [config.rpcUrl] } } })
    : bscTestnet;
  publicClient = createPublicClient({ chain, transport: http(config.rpcUrl) });
  if (local) {
    const [{ createFhevmCleartextClient }, { defineFhevmChain }] = await Promise.all([import('@fhevm/sdk/viem/cleartext'), import('@fhevm/sdk/chains')]);
    fhevm = createFhevmCleartextClient({ publicClient, chain: defineFhevmChain(config.localZama) });
    $('top').innerHTML = '<span class="sim">Local test network. Encryption is imitated here.</span>';
  } else fhevm = createFhevmClient({ publicClient, chain: zamaBscTestnet });
  base = { address: config.lookThrough, abi };
  $('own').hidden = false;
  await draw();
  const asked = Number(new URLSearchParams(location.search).get('case')) || config.featuredCase;
  if (asked) await showFinished(asked);
}

start().catch((e) => {
  console.error(e);
  $('top').innerHTML = `<span class="err">The page could not reach the test network. Reload to try again.</span> ${plain(e)}`;
});
