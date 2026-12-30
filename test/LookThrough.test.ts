import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import { network } from 'hardhat';
import { encodeAbiParameters, maxUint32 } from 'viem';

// @ts-ignore plain JS module
import { INDIA, MAJORITY, lookThrough } from '../lib/model.js';
// @ts-ignore plain JS module
import { breakIn, computeAll, flaggedPeople, prepareSetup, publicAnswer, send } from '../lib/live.js';
// @ts-ignore plain JS module
import { example } from '../lib/example.js';
// @ts-ignore plain JS module
import { COUNTRIES } from '../lib/countries.js';

type Line = { company?: number; person?: number; stake: number };
const X = 777; // Mr X
const FAR = 9_999_999_999n;

void describe('LookThrough', async () => {
  const connection = await network.create();
  const { fhevm, viem, networkHelpers } = connection as any;
  const h = fhevm.helpers;
  const wallets = await viem.getWalletClients();
  const [registrar, admin, secretary, investor, regulator, stranger, treasury] = wallets;
  const publicClient = await viem.getPublicClient();

  const setup = async (companies = 3, sandbox = false) => {
    const token = await viem.deployContract('TestDollar');
    const lt = await viem.deployContract('LookThrough', [token.address, sandbox]);
    await lt.write.setRegulator([regulator.account.address, true]);
    for (let i = 1; i <= companies; i++) {
      await lt.write.addCompany([`Company ${i}`, admin.account.address, secretary.account.address, treasury.account.address]);
    }
    return { lt, token };
  };

  const encryptLines = async (lt: any, lines: Line[], user = admin) => {
    const { encryptedValues, inputProof } = await fhevm.client.encryptValues({
      values: [
        ...lines.map((l) => ({ type: 'euint64', value: BigInt(l.person ?? 0) })),
        ...lines.map((l) => ({ type: 'euint32', value: l.stake })),
      ],
      contractAddress: lt.address,
      userAddress: user.account.address,
    });
    return [lines.map((l) => BigInt(l.company ?? 0)), encryptedValues.slice(0, lines.length), encryptedValues.slice(lines.length), inputProof];
  };

  const file = async (lt: any, id: number, lines: Line[], approve = true) => {
    await lt.write.fileRegister([BigInt(id), ...(await encryptLines(lt, lines))], { account: admin.account });
    const version = (await lt.read.companies([BigInt(id)]))[4];
    if (approve) await lt.write.approveRegister([BigInt(id), version], { account: secretary.account });
    return version;
  };

  const open = async (lt: any, o: { target?: number; limit?: number; rule?: number; inclusive?: boolean; deadline?: bigint; consent?: boolean } = {}) => {
    await lt.write.openCase(
      [BigInt(o.target ?? 1), regulator.account.address, o.limit ?? 2500, o.rule ?? 0, o.inclusive ?? true, o.deadline ?? FAR],
      { account: investor.account },
    );
    const id = await lt.read.caseCount();
    if (o.consent !== false) {
      for (const c of await lt.read.involvedCompanies([id])) await lt.write.consent([id, c], { account: admin.account });
    }
    return id;
  };

  const compute = async (lt: any, id: bigint, steps = 4n) => {
    let maxGas = 0n;
    let calls = 0;
    let maxCost = 0;
    while ((await lt.read.getCase([id])).status === 1) {
      const hash = await lt.write.compute([id, steps], { account: stranger.account });
      const r = await publicClient.getTransactionReceipt({ hash });
      if (r.gasUsed > maxGas) maxGas = r.gasUsed;
      maxCost = Math.max(maxCost, (await fhevm.computeTransactionHCU(hash)).globalHCU);
      if (++calls > 60) throw new Error('compute never finishes');
    }
    return { maxGas, calls, maxCost };
  };

  const answer = async (lt: any, id: bigint) => h.decryptPublicBool({ ebool: (await lt.read.getCase([id])).cleared });

  const settle = async (lt: any, id: bigint) => {
    const r = await h.decryptPublicBoolWithSignatures({ ebool: (await lt.read.getCase([id])).cleared });
    await lt.write.settle([id, r.clearValue, r.checkSignaturesArgs.decryptionProof]);
    return r.clearValue;
  };

  const fund = async (lt: any, token: any, id: bigint, amount: bigint) => {
    await token.write.faucet([1000n], { account: investor.account });
    await token.write.setOperator([lt.address, 281474976710655n > 9_999_999_999n ? 9_999_999_999 : 0], { account: investor.account });
    const e = await h.encryptUint64({ value: amount, contractAddress: lt.address, userAddress: investor.account.address });
    await lt.write.fund([id, e.externalEuint64, e.inputProof], { account: investor.account });
  };

  const balance = async (token: any, who: any) =>
    fhevm.cleartextDb.readUint64({ euint64: await token.read.confidentialBalanceOf([who.account.address]) });

  const canRead = async (fn: () => Promise<unknown>) => fn().then(() => true, () => false);

  // Mr X: 60% of A x 30% + 45% of B x 20% = 18% + 9% = 27%
  const hidden: Record<number, Line[]> = {
    1: [{ company: 2, stake: 3000 }, { company: 3, stake: 2000 }, { person: 1, stake: 2400 }, { person: 2, stake: 2400 }, { person: 3, stake: 200 }],
    2: [{ person: X, stake: 6000 }, { person: 4, stake: 4000 }],
    3: [{ person: X, stake: 4500 }, { person: 5, stake: 5500 }],
  };
  const fileAll = async (lt: any, regs: Record<number, Line[]>) => {
    for (const [id, lines] of Object.entries(regs)) await file(lt, Number(id), lines);
  };

  void it('finds the hidden 27% owner that no single path shows', async () => {
    const { lt } = await setup();
    await fileAll(lt, hidden);
    const id = await open(lt);
    await compute(lt, id);
    assert.equal(await answer(lt, id), false);

    const [, people] = await lt.read.caseSize([id]);
    const seen = new Map<bigint, bigint>();
    for (let p = 0n; p < people; p++) {
      const [person, total] = await lt.read.flagged([id, p]);
      const args = { contractAddress: lt.address, userAddress: regulator.account.address };
      seen.set(await h.decryptUint64({ euint64: person, ...args }), await h.decryptUint64({ euint64: total, ...args }));
    }
    // The regulator opens Mr X at exactly 27%, and nobody else.
    assert.deepEqual([...seen].filter(([k]) => k !== 0n), [[BigInt(X), 270_000_000_000n]]);
    assert.equal(seen.get(0n), 0n);
  });

  void it('passes the same companies when Mr X holds only one path', async () => {
    const { lt } = await setup();
    await fileAll(lt, { ...hidden, 3: [{ person: 6, stake: 4500 }, { person: 5, stake: 5500 }] });
    const id = await open(lt);
    await compute(lt, id);
    assert.equal(await answer(lt, id), true);
  });

  void it('treats exactly the limit correctly under both rules', async () => {
    const { lt } = await setup(1);
    await fileAll(lt, { 1: [{ person: 1, stake: 2500 }, { person: 2, stake: 2499 }, { person: 3, stake: 2499 }, { person: 4, stake: 2499 }, { person: 5, stake: 3 }] });
    const orMore = await open(lt, { inclusive: true });
    const moreThan = await open(lt, { inclusive: false });
    await compute(lt, orMore);
    await compute(lt, moreThan);
    assert.equal(await answer(lt, orMore), false);
    assert.equal(await answer(lt, moreThan), true);
  });

  void it('releases the money on a pass and returns it on a fail', async () => {
    for (const pass of [true, false]) {
      const { lt, token } = await setup();
      await fileAll(lt, pass ? { ...hidden, 3: [{ person: 5, stake: 10000 }] } : hidden);
      const id = await open(lt, { limit: pass ? 3000 : 2500 });
      await fund(lt, token, id, 600n);
      assert.equal(await balance(token, investor), 400n);
      await compute(lt, id);
      assert.equal(await settle(lt, id), pass);
      assert.equal(await balance(token, investor), pass ? 400n : 1000n);
      if (pass) assert.equal(await balance(token, treasury), 600n);
      assert.equal((await lt.read.getCase([id])).status, pass ? 3 : 4);
      await assert.rejects(settle(lt, id)); // no second payout
    }
  });

  void it('rejects a forged answer', async () => {
    const { lt } = await setup();
    await fileAll(lt, hidden);
    const id = await open(lt);
    await compute(lt, id);
    const r = await h.decryptPublicBoolWithSignatures({ ebool: (await lt.read.getCase([id])).cleared });
    assert.equal(r.clearValue, false);
    await assert.rejects(lt.write.settle([id, true, r.checkSignaturesArgs.decryptionProof]));
    await assert.rejects(lt.write.settle([id, true, '0x']));
  });

  void it('never passes a register that does not add up to 100%', async () => {
    const bad: Line[][] = [
      [{ person: 1, stake: 2000 }, { person: 2, stake: 2000 }], // 40%
      [{ person: 0, stake: 8000 }, { person: 2, stake: 2000 }], // 80% with no ID
      [{ person: 1, stake: Number(maxUint32) }, { person: 2, stake: 10001 }], // wraps around to 10000
      [{ person: 1, stake: 3000 }, { person: 1, stake: 3000 }, { person: 2, stake: 4000 }], // 60% split over two lines
      [{ person: 1, stake: 2147483648 }, { person: 3, stake: 2147483648 }, { person: 2, stake: 10000 }], // wraps too
    ];
    for (const lines of bad) {
      const { lt } = await setup(1);
      const version = await file(lt, 1, lines);
      const valid = await h.decryptBool({ ebool: await lt.read.registerValid([1n, version]), contractAddress: lt.address, userAddress: secretary.account.address });
      assert.equal(valid, false);
      const id = await open(lt, { limit: 10000, inclusive: false });
      await compute(lt, id);
      assert.equal(await answer(lt, id), false);
    }
  });

  void it('allows blank padding lines that hide how many holders there are', async () => {
    const { lt } = await setup(1);
    await fileAll(lt, { 1: [{ person: 1, stake: 2000 }, { person: 2, stake: 2000 }, { person: 3, stake: 2000 }, { person: 4, stake: 2000 }, { person: 5, stake: 2000 }, { stake: 0 }, { stake: 0 }, { stake: 0 }] });
    const id = await open(lt);
    await compute(lt, id);
    assert.equal(await answer(lt, id), true);
  });

  void it('keeps every number closed to outsiders, the investor and the regulator', async () => {
    const { lt } = await setup();
    await fileAll(lt, hidden);
    const id = await open(lt);
    await compute(lt, id);
    const line = await lt.read.registerLine([2n, 1n, 0n]);
    for (const [who, expected] of [[admin, true], [secretary, true], [investor, false], [regulator, false], [stranger, false]] as const) {
      const args = { contractAddress: lt.address, userAddress: who.account.address };
      assert.equal(await canRead(() => h.decryptUint32({ euint32: line.stake, ...args })), expected);
      assert.equal(await canRead(() => h.decryptUint64({ euint64: line.person, ...args })), expected);
    }
    const [person] = await lt.read.flagged([id, 3n]);
    for (const who of [admin, investor, stranger]) {
      assert.equal(await canRead(() => h.decryptUint64({ euint64: person, contractAddress: lt.address, userAddress: who.account.address })), false);
    }
  });

  void it('publishes only the single pass or fail answer', async () => {
    const { lt } = await setup();
    await fileAll(lt, hidden);
    const id = await open(lt);
    await compute(lt, id);
    const [, people] = await lt.read.caseSize([id]);
    const publicly = (euint64: any) => canRead(() => h.decryptPublicUint64({ euint64 }));
    for (let p = 0n; p < people; p++) {
      for (const handle of await lt.read.flagged([id, p])) assert.equal(await publicly(handle), false);
    }
    for (const [c, lines] of Object.entries(hidden)) {
      for (let i = 0n; i < BigInt(lines.length); i++) {
        const line = await lt.read.registerLine([BigInt(c), 1n, i]);
        assert.equal(await publicly(line.person), false);
        assert.equal(await canRead(() => h.decryptPublicUint32({ euint32: line.stake })), false);
      }
      assert.equal(await canRead(async () => h.decryptPublicBool({ ebool: await lt.read.registerValid([BigInt(c), 1n]) })), false);
    }
    assert.equal(await canRead(async () => h.decryptPublicBool({ ebool: (await lt.read.getCase([id])).anyOver })), false);
    assert.equal(await canRead(() => answer(lt, id)), true);
  });

  void it('will not compute until every company agrees to that exact question', async () => {
    const { lt } = await setup();
    await fileAll(lt, hidden);
    const id = await open(lt, { consent: false });
    await assert.rejects(lt.write.compute([id, 1n]), /ConsentMissing/);
    await lt.write.consent([id, 1n], { account: admin.account });
    await assert.rejects(lt.write.consent([id, 1n], { account: admin.account }), /BadInput/);
    await assert.rejects(lt.write.consent([id, 2n], { account: investor.account }), /NotAllowed/);
    await lt.write.consent([id, 2n], { account: admin.account });
    await assert.rejects(lt.write.compute([id, 1n]), /ConsentMissing/);
    await lt.write.consent([id, 3n], { account: admin.account });
    await lt.write.compute([id, 1n]);
    // Consent does not carry over to a second question.
    const second = await open(lt, { consent: false, limit: 1000 });
    await assert.rejects(lt.write.compute([second, 1n]), /ConsentMissing/);
  });

  void it('blocks unsigned registers and changes made during a check', async () => {
    const { lt, token } = await setup();
    await file(lt, 1, hidden[1]);
    await file(lt, 2, hidden[2]);
    await file(lt, 3, hidden[3], false);
    await assert.rejects(open(lt), /RegisterNotApproved/);
    await lt.write.approveRegister([3n, 1n], { account: secretary.account });

    const clean = { ...hidden, 3: [{ person: 5, stake: 10000 }] };
    await file(lt, 3, clean[3]);
    const id = await open(lt);
    await fund(lt, token, id, 500n);
    await compute(lt, id);
    assert.equal(await answer(lt, id), true);
    await assert.rejects(lt.write.cancel([id], { account: investor.account }), /BadStatus/);
    await file(lt, 3, hidden[3]); // Mr X slips in after the check
    await assert.rejects(settle(lt, id), /StaleRegister/);
    await lt.write.cancel([id], { account: investor.account });
    assert.equal(await balance(token, investor), 1000n);
    await assert.rejects(lt.write.cancel([id], { account: investor.account }), /BadStatus/);
  });

  void it('returns the money after the deadline', async () => {
    const { lt, token } = await setup();
    await fileAll(lt, hidden);
    const deadline = BigInt((await networkHelpers.time.latest()) + 1000);
    const id = await open(lt, { deadline });
    await fund(lt, token, id, 500n);
    await assert.rejects(lt.write.cancel([id], { account: stranger.account }), /NotAllowed/);
    await networkHelpers.time.increase(2000);
    await assert.rejects(lt.write.compute([id, 1n]), /Expired/);
    await lt.write.cancel([id], { account: investor.account });
    assert.equal(await balance(token, investor), 1000n);
  });

  void it('stops circular and over-deep ownership', async () => {
    const { lt } = await setup(4);
    await fileAll(lt, { 1: [{ company: 2, stake: 10000 }], 2: [{ company: 1, stake: 10000 }] });
    await assert.rejects(open(lt), /TooDeep/);
    await fileAll(lt, { 1: [{ company: 2, stake: 10000 }], 2: [{ company: 3, stake: 10000 }], 3: [{ company: 4, stake: 10000 }], 4: [{ person: X, stake: 10000 }] });
    await assert.rejects(open(lt), /TooDeep/);
    // Two layers of holding companies is fine: 100% all the way up.
    await file(lt, 3, [{ person: X, stake: 10000 }]);
    const id = await open(lt, { limit: 10000 });
    await compute(lt, id);
    assert.equal(await answer(lt, id), false);
  });

  void it('limits who can do what', async () => {
    const { lt } = await setup(1);
    await assert.rejects(lt.write.setRegulator([stranger.account.address, true], { account: stranger.account }), /NotAllowed/);
    await assert.rejects(lt.write.addCompany(['Z', admin.account.address, secretary.account.address, treasury.account.address], { account: stranger.account }), /NotAllowed/);
    await assert.rejects(lt.write.addCompany(['Z', admin.account.address, admin.account.address, treasury.account.address]), /BadInput/);
    await assert.rejects(lt.write.fileRegister([1n, ...(await encryptLines(lt, [{ person: 1, stake: 10000 }], stranger))], { account: stranger.account }), /NotAllowed/);
    await file(lt, 1, [{ person: 1, stake: 10000 }], false);
    await assert.rejects(lt.write.approveRegister([1n, 1n], { account: admin.account }), /NotAllowed/);
    await lt.write.approveRegister([1n, 1n], { account: secretary.account });
    await assert.rejects(lt.write.openCase([1n, stranger.account.address, 2500, 0, true, FAR]), /BadInput/);
  });

  void it('matches the plain calculator on random structures', async () => {
    let seed = 20261230;
    const rnd = (n: number) => ((seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff), seed % n);
    const split = (n: number) => {
      const cuts = Array.from({ length: n - 1 }, () => rnd(10001)).sort((a, b) => a - b);
      return [...cuts, 10000].map((c, i) => c - (i ? cuts[i - 1] : 0));
    };
    const seen = { pass: 0, fail: 0, majorityFlags: 0 };
    for (let round = 0; round < 90; round++) {
      const people = () => 1 + rnd(5);
      // One line per person, as the contract requires.
      const tidy = (lines: Line[]) =>
        lines.reduce<Line[]>((out, l) => {
          const same = l.person && out.find((o) => o.person === l.person);
          if (same) same.stake += l.stake;
          else out.push({ ...l });
          return out;
        }, []);
      const raw: Record<number, Line[]> = {
        4: split(2).map((stake) => ({ person: people(), stake })),
        3: split(3).map((stake, i) => (i === 0 ? { company: 4, stake } : { person: people(), stake })),
        2: split(3).map((stake, i) => (i === 0 && rnd(2) ? { company: 4, stake } : { person: people(), stake })),
        1: split(5).map((stake, i) => (i < 2 ? { company: i + 2, stake } : { person: people(), stake })),
      };
      const regs = Object.fromEntries(Object.entries(raw).map(([c, l]) => [c, tidy(l)])) as Record<number, Line[]>;
      const rule = round % 3;
      const limit = [1000, 2500, 4000, 5000][rnd(4)];
      const inclusive = rnd(2) === 1;
      const expected = lookThrough({ registers: regs, target: 1, limitBps: limit, inclusive, rule });
      const { lt } = await setup(4);
      await fileAll(lt, regs);
      const id = await open(lt, { limit, inclusive, rule });
      await compute(lt, id, 6n);
      assert.equal(await answer(lt, id), expected.cleared, JSON.stringify({ regs, limit, inclusive }));
      const [, n] = await lt.read.caseSize([id]);
      const found = new Map<string, string>();
      for (let p = 0n; p < n; p++) {
        const [person, total] = await lt.read.flagged([id, p]);
        const who = await fhevm.cleartextDb.readUint64({ euint64: person });
        if (who) found.set(String(who), String(await fhevm.cleartextDb.readUint64({ euint64: total })));
      }
      assert.deepEqual([...found].sort(), expected.over.map(([a, b]: [number, bigint]) => [String(a), String(b)]).sort());
      seen[expected.cleared ? 'pass' : 'fail']++;
      if (rule !== 0 && expected.over.length) seen.majorityFlags++;
    }
    assert.ok(seen.pass > 5 && seen.fail > 5 && seen.majorityFlags > 5, JSON.stringify(seen));
    console.log('random structures', seen);
  });

  void it('fits the network limits at the largest allowed size', async () => {
    const { lt } = await setup(3);
    const eight = (from: number): Line[] => Array.from({ length: 8 }, (_, i) => ({ person: from + i, stake: 1250 }));
    await fileAll(lt, { 1: [{ company: 2, stake: 5000 }, { company: 3, stake: 5000 }], 2: eight(1), 3: eight(5) });
    const id = await open(lt);
    const r = await compute(lt, id, 2n);
    assert.equal(await answer(lt, id), true);
    assert.ok(r.maxCost < 20_000_000);
    assert.ok(r.maxGas < 16_000_000n);
    console.log('largest case: calls', r.calls, 'max gas', r.maxGas, 'max encrypted work', r.maxCost, 'of 20000000');
    await file(lt, 1, [{ company: 2, stake: 5000 }, { company: 3, stake: 4000 }, { person: 1, stake: 1000 }]);
    await assert.rejects(open(lt), /TooManyLines/);
  });

  void it('gives a clearance other contracts can read, which dies when a register changes', async () => {
    const { lt } = await setup();
    const clean = { ...hidden, 3: [{ person: 5, stake: 10000 }] };
    assert.equal((await lt.read.clearance([1n]))[0], false);
    await fileAll(lt, hidden);
    const failing = await open(lt);
    await compute(lt, failing);
    await settle(lt, failing);
    assert.equal((await lt.read.clearance([1n]))[0], false); // a failed case clears nothing
    await file(lt, 3, clean[3]);
    const id = await open(lt);
    await compute(lt, id);
    await settle(lt, id);
    const [valid, caseId, limit, , inclusive, at] = await lt.read.clearance([1n]);
    assert.deepEqual([valid, caseId, limit, inclusive], [true, id, 2500, true]);
    assert.ok(at > 0n);
    await file(lt, 3, hidden[3]);
    assert.equal((await lt.read.clearance([1n]))[0], false);
  });

  void it('lets one new wallet run the whole live flow in the sandbox', async () => {
    const { lt, token } = await setup(1, true);
    const user = stranger.account.address;
    const clients = { publicClient, walletClient: stranger };
    const base = { publicClient, fhevm: fhevm.client, abi: lt.abi, address: lt.address };
    for (const pass of [false, true]) {
      const registers = example();
      if (pass) registers[3].lines[0].person = 16;
      await send(clients, { address: token.address, abi: token.abi, functionName: 'faucetFor', args: [lt.address, 1000n] });
      const before = await balance(token, stranger);
      const { calls, caseId } = await prepareSetup({ ...base, user, registers, limitBps: 2500, amount: 500 });
      const setupTx = await send(clients, { ...base, functionName: 'multicall', args: [calls] });
      assert.equal(await balance(token, stranger), before - 500n);
      const txs: string[] = [];
      const done = await computeAll(clients, { ...base, caseId, onTx: (t: string) => txs.push(t) });
      const { cleared, proof } = await publicAnswer({ ...base, handle: done.cleared });
      assert.equal(cleared, pass);
      await send(clients, { ...base, functionName: 'settle', args: [caseId, cleared, proof] });
      assert.equal(await balance(token, stranger), before);
      const people = await flaggedPeople({ ...base, caseId, signerAddress: user, signer: stranger });
      assert.deepEqual(people, pass ? [] : [[777, 270_000_000_000n]]);
      const company = (await lt.read.involvedCompanies([caseId]))[1];
      const line = await lt.read.registerLine([company, 1n, 0n]);
      const refused = await breakIn({ ...base, handle: line.stake });
      assert.ok(refused.reason.length > 0);
      if (!pass) {
        const cost = await fhevm.computeTransactionHCU(txs[0]);
        console.log('live flow: set-up gas', setupTx.receipt.gasUsed, 'calculation transactions', txs.length, 'encrypted work', cost.globalHCU, 'depth', cost.maxHCUDepth);
        console.log('stranger refused with:', refused.reason.slice(0, 160));
      }
    }
  });

  void it('keeps the sandbox shortcuts out of a normal deployment', async () => {
    const { lt } = await setup(1);
    const me = stranger.account.address;
    assert.equal(await lt.read.sandbox(), false);
    await assert.rejects(lt.write.addCompany(['Z', me, me, me], { account: stranger.account }), /NotAllowed/);
    // Batching must not let anyone borrow somebody else's role.
    const { encodeFunctionData } = await import('viem');
    const data = encodeFunctionData({ abi: lt.abi, functionName: 'setRegulator', args: [me, true] });
    await assert.rejects(lt.write.multicall([[data]], { account: stranger.account }));
  });

  const flaggedNow = async (lt: any, id: bigint) => {
    const [, n] = await lt.read.caseSize([id]);
    const found = new Map<number, bigint>();
    for (let p = 0n; p < n; p++) {
      const [person, total] = await lt.read.flagged([id, p]);
      const who = Number(await fhevm.cleartextDb.readUint64({ euint64: person }));
      if (who) found.set(who, await fhevm.cleartextDb.readUint64({ euint64: total }));
    }
    return [...found];
  };

  void it('gives a different answer under the majority-stake rule', async () => {
    const { lt } = await setup();
    // Mr X is behind Alder only: 60% x 30% = 18% by multiplying, but all 30% under the majority rule.
    await fileAll(lt, { ...hidden, 3: [{ person: 6, stake: 4500 }, { person: 5, stake: 5500 }] });
    const multiply = await open(lt, { limit: 2500, rule: 0 });
    const majority = await open(lt, { limit: 2500, rule: INDIA });
    await compute(lt, multiply);
    await compute(lt, majority);
    assert.equal(await answer(lt, multiply), true);
    assert.equal(await answer(lt, majority), false);
    assert.deepEqual(await flaggedNow(lt, majority), [[X, 300_000_000_000n]]);
  });

  void it('needs more than half at every level, and ignores people with direct shares only', async () => {
    const target: Line[] = [{ company: 2, stake: 1500 }, { person: 1, stake: 4000 }, { person: 2, stake: 4500 }];
    const cases: [Line[], [number, bigint][]][] = [
      [[{ person: X, stake: 5000 }, { person: 9, stake: 5000 }], []], // exactly half is not a majority
      [[{ person: X, stake: 5001 }, { person: 9, stake: 4999 }], [[X, 150_000_000_000n]]],
      [[{ person: 1, stake: 7000 }, { person: 9, stake: 3000 }], [[1, 550_000_000_000n]]], // 40% direct + 15%
      [[{ company: 3, stake: 7000 }, { person: 9, stake: 3000 }], [[X, 150_000_000_000n]]], // the 70% x 100% x 15% example
    ];
    for (const [holder, expected] of cases) {
      const { lt } = await setup();
      await fileAll(lt, { 1: target, 2: holder, 3: [{ person: X, stake: 10000 }] });
      const id = await open(lt, { limit: 1000, rule: INDIA });
      await compute(lt, id);
      assert.deepEqual(await flaggedNow(lt, id), expected);
      assert.equal(await answer(lt, id), expected.length === 0);
    }
  });

  void it('refuses the same holding company twice in one register', async () => {
    const { lt } = await setup();
    await assert.rejects(file(lt, 1, [{ company: 2, stake: 3000 }, { company: 2, stake: 7000 }]), /BadInput/);
  });

  void it('opens the example share sale only while the clearance is good', async () => {
    const { lt } = await setup();
    const sale = await viem.deployContract('GatedShareSale', [lt.address, 1n]);
    await fileAll(lt, { 1: [{ company: 2, stake: 900 }, { person: 1, stake: 9100 }], 2: [{ person: X, stake: 10000 }] });
    const run = async (o: any) => {
      const id = await open(lt, o);
      await compute(lt, id);
      assert.equal(await settle(lt, id), true);
    };
    await assert.rejects(sale.write.reserve([5n]), /OwnersNotCleared/);
    await run({ limit: 9500, rule: 0 }); // passes, but the question was too weak for this sale
    await assert.rejects(sale.write.reserve([5n]), /OwnersNotCleared/);
    await run({ limit: 1000, rule: INDIA });
    await sale.write.reserve([5n]);
    await file(lt, 2, [{ person: 4, stake: 10000 }]);
    await assert.rejects(sale.write.reserve([5n]), /OwnersNotCleared/);
  });

  void it('files the largest register within the network limits', async () => {
    const { lt } = await setup(1);
    const args = await encryptLines(lt, Array.from({ length: 8 }, (_, i) => ({ person: i + 1, stake: 1250 })));
    const hash = await lt.write.fileRegister([1n, ...args], { account: admin.account });
    const cost = await fhevm.computeTransactionHCU(hash);
    const { gasUsed } = await publicClient.getTransactionReceipt({ hash });
    assert.ok(cost.globalHCU < 20_000_000 && cost.maxHCUDepth < 5_000_000 && gasUsed < 16_000_000n);
    console.log('largest register: encrypted work', cost.globalHCU, 'depth', cost.maxHCUDepth, 'gas', gasUsed);
  });

  void it('gives each country its own answer for the same encrypted registers', async () => {
    const { lt } = await setup();
    // Mr X is behind Alder only: 18% by multiplying, 30% by a majority test. J. Park and L. Costa hold 24% directly.
    const registers = example();
    registers[3].lines[0].person = 16;
    const plain = Object.fromEntries(Object.entries(registers).map(([c, r]: any) => [c, r.lines]));
    await fileAll(lt, plain);
    const people: Record<string, number[]> = { VN: [], IN: [12, X], NG: [11, 12, 13, 14, 16, X], BR: [], GB: [X], US: [] };
    for (const [code, c] of Object.entries<any>(COUNTRIES)) {
      const id = await open(lt, { limit: c.limitBps, rule: c.rule, inclusive: c.inclusive });
      await compute(lt, id);
      const expected = lookThrough({ registers: plain, target: 1, ...c });
      const found = (await flaggedNow(lt, id)).map(([p]) => p).sort((a, b) => a - b);
      assert.deepEqual(found, expected.over.map(([p]: [number]) => p).sort((a: number, b: number) => a - b), code);
      assert.deepEqual(found, people[code], code);
      assert.equal(await answer(lt, id), people[code].length === 0, code);
    }
  });

  void it('counts direct shares alone under the UK test but not under the Indian one', async () => {
    const { lt } = await setup();
    await fileAll(lt, { 1: [{ company: 2, stake: 2000 }, { person: 1, stake: 8000 }], 2: [{ person: 2, stake: 10000 }] });
    const uk = await open(lt, { limit: 2500, rule: MAJORITY, inclusive: false });
    const india = await open(lt, { limit: 2500, rule: INDIA, inclusive: false });
    await compute(lt, uk);
    await compute(lt, india);
    assert.deepEqual((await flaggedNow(lt, uk)).map(([p]) => p), [1]);
    assert.deepEqual(await flaggedNow(lt, india), []);
  });
});
