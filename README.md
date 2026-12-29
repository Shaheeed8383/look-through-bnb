# Look-Through

**Find a hidden controlling owner across layers of companies, without opening anyone's shareholder register.**

Built with Zama's encrypted computation (FHE) for BNB Chain. Status: working prototype, tested locally only. It is **not deployed, not audited and not for real money**.

## The problem

Mr X owns 60% of Alder, which owns 30% of Northgate: 18%. He also owns 45% of Birch, which owns 20% of Northgate: 9%. Each path looks safe under a 25% limit. Together he holds 27%. Finding him today means every company has to show its shareholder register.

## How it works

1. Each company files its register encrypted. Its company secretary checks and signs it.
2. An investor asks one question, such as "does anyone hold 25% or more of Northgate?", and locks the investment.
3. Every company whose register is needed must agree to that exact question.
4. The contract multiplies and adds the encrypted stakes along every path, per person.
5. Zama's network signs one public answer. Pass: the money is released. Fail: it goes back.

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
- A register that does not add up to exactly 100% can never pass. Oversized numbers cannot wrap around to fake 100%.
- A register changed after the case opens blocks the release, and the investor can cancel.
- Circular ownership, and more than two layers of holding companies, are rejected instead of being skipped.

## Known limits

- It cannot detect a false register. It relies on the secretary's signature, and on one person having one ID everywhere.
- The registrar is trusted to add real companies and regulators.
- The regulator's results are listed per path, so they also show which paths lead to a flagged person.
- "Fail" does not tell the public whether someone reached the limit or a register was invalid.
- It multiplies stakes along each chain. Some laws treat majority-held chains differently, and control can exist without shares. This is not legal advice.
- Limits: 8 lines per register, 24 lines and 16 people per case.

## Run it

Needs Node 22.23 or newer.

```
npm install
npm test
```

Open `web/index.html` for the demo. The page is a **simulation**: it runs the plain calculator in `lib/model.js`, not the encrypted contract. The tests compare the two on 25 random company structures.

To rebuild the page after editing `web/template.html`: `node scripts/build-page.mjs`

The tests use Zama's local test network, which imitates encryption. They do not prove behaviour on BNB testnet.

## Not done yet

- Deployment to BNB testnet and a check against Zama's live service
- Connecting the page to the deployed contract
- Independent security review
