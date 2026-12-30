# Look-Through

**Find a hidden controlling owner across layers of companies, without opening anyone's shareholder register.**

Built with Zama's encrypted computation (FHE) for BNB Chain. Status: working prototype. **Not audited and not for real money.** If `docs/EVIDENCE.md` exists, it lists the runs on BNB test network; otherwise it has only been tested locally.

## The problem

Mr X owns 60% of Alder, which owns 30% of Northgate: 18%. He also owns 45% of Birch, which owns 20% of Northgate: 9%. Each path looks safe under a 25% limit. Together he holds 27%. Finding him today means every company has to show its shareholder register.

## How it works

1. Each company files its register encrypted. Its company secretary checks and signs it.
2. An investor asks one question, such as "does anyone hold 25% or more of Northgate?", and locks the investment.
3. Every company whose register is needed must agree to that exact question.
4. The contract multiplies and adds the encrypted stakes along every path, per person.
5. Zama's network signs one public answer. Pass: the money is released. Fail: it goes back.

## Six countries, three ways of counting

| Country | Limit | Counting |
|---|---|---|
| Vietnam | 25% or more | Multiply along each chain, then add |
| India | 10% or more | India's majority-stake test |
| Nigeria | 5% or more | Multiply along each chain, then add |
| Brazil | More than 25% | Multiply along each chain, then add |
| United Kingdom | More than 25% | A majority at every level counts as the whole holding |
| United States | 25% or more | Multiply along each chain, then add |

These are simplified versions of each country's share test, with a link to the source in `lib/countries.js`. The table below shows the main difference.


| Rule | How it counts | Mr X: 60% of Alder, which holds 30% |
|---|---|---|
| Proportional | Multiply along each chain, then add the chains | 18% |
| Majority stake (India) | More than half at every level counts as the whole holding, plus direct shares. People with direct shares only are not reported | 30% |

The India row follows the majority-stake test for bodies corporate in rule 2(1)(h) of India's [Companies (Significant Beneficial Owners) Rules, 2018](https://indiankanoon.org/doc/4777795/), which uses a 10% limit. The United Kingdom count is the same, except that people with direct shares only are reported too. All of them run on encrypted numbers. `contracts/examples/GatedShareSale.sol` shows another contract using the result.

## What stays encrypted, and who can open it

| Data | Who can open it |
|---|---|
| People and percentages in a register | That company's admin and secretary |
| A person who reaches the limit, and their total | The regulator chosen for that case |
| Anyone below the limit | Nobody through the case, including the regulator |
| Investment amount | The investor and the target company's admin |
| Pass or fail | Everyone |

Public: which company owns which, how many lines each register has (blank lines can pad this), the limit, wallet addresses and timing.

## Protections

- Consent is per question. Otherwise someone could repeat the check with different limits and work out the numbers.
- One line per person, so 60% cannot be split into 30% and 30% to hide a majority.
- A register that does not add up to exactly 100% can never pass. Oversized numbers cannot wrap around to fake 100%.
- A register changed after the case opens blocks the release, and the investor can cancel.
- Circular ownership, and more than two layers of holding companies, are rejected instead of being skipped.

## Known limits

- It cannot detect a false register. It relies on the secretary's signature, and on one person having one ID everywhere.
- The registrar is trusted to add real companies and regulators.
- The regulator's results are listed per path, so they also show which paths lead to a flagged person.
- "Fail" does not tell the public whether someone reached the limit or a register was invalid.
- It counts shares only. Voting rights, dividends, trusts, partnerships, LLPs, relatives acting together and private agreements are not covered. This is not legal advice.
- Under the majority-stake rule, a majority built up through several companies together is not detected; each company in a chain is tested by its own holder.
- Limits: 8 lines per register, 24 lines and 16 people per case.

- In the public sandbox one wallet can play every role, so nothing there proves who really owns anything. The contract refuses to start in sandbox mode on BNB mainnet.

## Use it from another contract

`clearance(companyId)` tells a token sale or lending app whether a company has a current pass, for which limit and since when. It turns invalid as soon as any register behind it changes.

## Run it

Needs Node 22.23 or newer.

```
npm install
npm test
npx hardhat build
npm run site
```

`site/index.html` is a demo that runs plain numbers in the browser. `site/live.html` uses a wallet and the real contract, once it is deployed.

The tests use Zama's local test network, which imitates encryption. They do not prove behaviour on BNB test network.

### Put it on BNB test network

Open `deploy.html` on the hosted site and create both contracts from your own wallet. The page never sees your key. Use a new wallet that holds only free test BNB. Then run every step on `live.html` in the same browser, and save the addresses as `site/deployment.json`.

`scripts/deploy.ts` does the same from a terminal, with the key held in Hardhat's encrypted store.

### Rehearse it locally

In one window run `npx hardhat node`. In another:

```
npx hardhat run scripts/deploy.ts --network localhost
python3 test/browser/live.py     # the live page, desktop and phone
python3 test/browser/deploy.py   # creates the contracts by wallet, then runs a case
```

Delete `site/deployment.json` afterwards, so the public site does not point at your computer.

## Not done yet

- The run on BNB test network
- Independent security review

Answers to the judging questions: `docs/JUDGES.md`
