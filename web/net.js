// What the live page and the deploy page share: the network, the wallet and the saved addresses.
import { createWalletClient, custom, defineChain } from 'viem';
import { bscTestnet } from 'viem/chains';

const SAVED = 'look-through-deployment';
export const PUBLIC = { chainId: 97, rpcUrl: 'https://bsc-testnet-rpc.publicnode.com', explorer: 'https://testnet.bscscan.com' };
export const FAUCET = 'https://www.bnbchain.org/en/testnet-faucet';
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
export const json = async (file) => {
  const r = await fetch(file, { cache: 'no-store' }).catch(() => null);
  return r?.ok ? r.json().catch(() => null) : null;
};
/** Addresses made by deploy.html in this browser. Never read from the page address, so a link can't swap the contract. */
export function saved() {
  try {
    const d = JSON.parse(localStorage.getItem(SAVED));
    return [d?.lookThrough, d?.testDollar].every((a) => /^0x[0-9a-fA-F]{40}$/.test(a)) ? d : null;
  } catch { return null; }
}
export function save(d) { try { localStorage.setItem(SAVED, JSON.stringify(d)); } catch { /* private window: the text box still shows them */ } }

export const chainOf = (c) =>
  c.chainId === 31337
    ? defineChain({ id: 31337, name: 'Local test', nativeCurrency: { name: 'Test', symbol: 'T', decimals: 18 }, rpcUrls: { default: { http: [c.rpcUrl] } } })
    : bscTestnet;

export async function connectWallet(chain) {
  if (!window.ethereum) throw new Error('No wallet found. Install a browser wallet such as MetaMask, or open this page inside your wallet app.');
  const [account] = await window.ethereum.request({ method: 'eth_requestAccounts' });
  const walletClient = createWalletClient({ account, chain, transport: custom(window.ethereum) });
  if ((await walletClient.getChainId()) !== chain.id) {
    try { await walletClient.switchChain({ id: chain.id }); } catch (e) {
      if (/denied|rejected/i.test(String(e?.message))) throw e;
      await walletClient.addChain({ chain });
      await walletClient.switchChain({ id: chain.id });
    }
  }
  window.ethereum.on?.('accountsChanged', () => location.reload());
  window.ethereum.on?.('chainChanged', () => location.reload());
  return { account, walletClient };
}

export function plain(e) {
  const m = String(e?.shortMessage ?? e?.message ?? e);
  if (/denied|rejected/i.test(m)) return 'You cancelled the signature. Nothing was sent. You can try again.';
  if (/insufficient funds|exceeds the balance/i.test(m)) return `This wallet has no test BNB for the network fee. <a href="${FAUCET}" target="_blank" rel="noopener">Get free test BNB</a>, then try again.`;
  if (/NotAllowed/.test(m)) return 'Someone else set up a case at the same moment. Press the button again.';
  return esc(m.slice(0, 260));
}
