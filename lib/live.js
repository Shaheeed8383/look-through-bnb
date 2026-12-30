// The live flow, shared by the website, the deploy self-check and the tests, so all three run the same code.
import { encodeFunctionData } from 'viem';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';

const DAY = 86_400n;

/** Encrypts every number in the example and prepares one transaction that sets up and funds a case. */
export async function prepareSetup({ publicClient, fhevm, abi, address, user, registers, limitBps, rule = 0, inclusive = true, amount }) {
  const read = (functionName, args) => publicClient.readContract({ address, abi, functionName, args });
  const [companies, cases, block] = await Promise.all([read('companyCount'), read('caseCount'), publicClient.getBlock()]);
  // Example ids 1, 2, 3 become the next free ids on the contract. If somebody else gets in first, the
  // transaction reverts because the caller does not control those companies; it can simply be retried.
  const id = (n) => companies + BigInt(n);
  const caseId = cases + 1n;
  const order = Object.keys(registers).map(Number).sort((a, b) => a - b);
  const lines = order.flatMap((c) => registers[c].lines);

  const { encryptedValues, inputProof } = await fhevm.encryptValues({
    values: [
      ...lines.map((l) => ({ type: 'euint64', value: BigInt(l.person ?? 0) })),
      ...lines.map((l) => ({ type: 'euint32', value: l.stake })),
      { type: 'euint64', value: BigInt(amount) },
    ],
    contractAddress: address,
    userAddress: user,
  });
  const people = encryptedValues.slice(0, lines.length);
  const stakes = encryptedValues.slice(lines.length, 2 * lines.length);

  const calls = [];
  const add = (functionName, args) => calls.push(encodeFunctionData({ abi, functionName, args }));
  for (const c of order) add('addCompany', [registers[c].name, user, user, user]);
  let at = 0;
  for (const c of order) {
    const n = registers[c].lines.length;
    const holders = registers[c].lines.map((l) => (l.company ? id(l.company) : 0n));
    add('fileRegister', [id(c), holders, people.slice(at, at + n), stakes.slice(at, at + n), inputProof]);
    add('approveRegister', [id(c), 1n]);
    at += n;
  }
  add('openCase', [id(1), user, limitBps, rule, inclusive, block.timestamp + DAY]);
  for (const c of order) add('consent', [caseId, id(c)]);
  add('fund', [caseId, encryptedValues.at(-1), inputProof]);
  return { calls, caseId };
}

/** Sends a transaction after a dry run, waits for it, and fails loudly if it reverted. */
export async function send({ publicClient, walletClient }, { address, abi, functionName, args }) {
  const account = walletClient.account;
  await publicClient.simulateContract({ address, abi, functionName, args, account });
  const hash = await walletClient.writeContract({ address, abi, functionName, args, chain: walletClient.chain, account });
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error('The transaction failed: ' + hash);
  return { hash, receipt };
}

/** Finishes the calculation in as few transactions as the network allows. */
export async function computeAll(clients, { address, abi, caseId, onTx = () => {} }) {
  let steps = 40n;
  for (let i = 0; i < 80; i++) {
    const k = await clients.publicClient.readContract({ address, abi, functionName: 'getCase', args: [caseId] });
    if (k.status !== 1) return k;
    try {
      onTx((await send(clients, { address, abi, functionName: 'compute', args: [caseId, steps] })).hash);
    } catch (e) {
      // Too much encrypted work for one transaction: try smaller pieces. Never retry a refused signature.
      if (/denied|rejected/i.test(String(e?.message)) || steps === 1n) throw e;
      steps = steps > 4n ? steps / 2n : 1n;
    }
  }
  throw new Error('The calculation did not finish');
}

export async function publicAnswer({ fhevm, handle }) {
  const r = await fhevm.decryptPublicValuesWithSignatures({ encryptedValues: [handle] });
  return { cleared: Boolean(r.clearValues[0].value), proof: r.checkSignaturesArgs.decryptionProof };
}

/** Opens values privately. `signer` signs a free message; nothing is sent to the blockchain. */
export async function openPrivately({ fhevm, address, signerAddress, signer, handles }) {
  const transportKeyPair = await fhevm.generateTransportKeyPair();
  const signedPermit = await fhevm.signLegacyDecryptionPermit({
    contractAddresses: [address],
    startTimestamp: Math.floor(Date.now() / 1000) - 300,
    durationSeconds: 86_400,
    signerAddress,
    signer,
    transportKeyPair,
  });
  const values = await fhevm.decryptValues({ encryptedValues: handles, contractAddress: address, transportKeyPair, signedPermit });
  return values.map((v) => v.value);
}

/** What the chosen regulator can see: only people over the limit. */
export async function flaggedPeople({ publicClient, fhevm, address, abi, caseId, signerAddress, signer }) {
  const [, n] = await publicClient.readContract({ address, abi, functionName: 'caseSize', args: [caseId] });
  const rows = await Promise.all(
    Array.from({ length: Number(n) }, (_, p) =>
      publicClient.readContract({ address, abi, functionName: 'flagged', args: [caseId, BigInt(p)] }),
    ),
  );
  const values = await openPrivately({ fhevm, address, signerAddress, signer, handles: rows.flat() });
  const found = new Map();
  for (let i = 0; i < values.length; i += 2) if (values[i] !== 0n) found.set(Number(values[i]), values[i + 1]);
  return [...found];
}

/** A brand-new stranger asks to open one encrypted value. Resolves to the refusal, or throws if it was let in. */
export async function breakIn({ fhevm, address, handle }) {
  const stranger = privateKeyToAccount(generatePrivateKey());
  let opened;
  try {
    opened = await openPrivately({ fhevm, address, signerAddress: stranger.address, signer: stranger, handles: [handle] });
  } catch (e) {
    const reason = String(e?.shortMessage ?? e?.message ?? e);
    // A dropped connection is not proof of privacy, so only an actual refusal counts.
    if (!/not authorized|not allowed|unauthorized/i.test(reason)) throw new Error('Could not run the test: ' + reason);
    return { stranger: stranger.address, reason };
  }
  throw new Error('PRIVACY FAILURE: a stranger opened ' + opened);
}
