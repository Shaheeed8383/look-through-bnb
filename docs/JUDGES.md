# Zama's five judging questions, answered

**Use case: does confidentiality unlock something new? Would it break if the data were public?**
Today, finding a hidden owner means every company in the chain shows its shareholder register to somebody. Look-Through combines registers from companies that do not trust each other, and publishes one yes or no. With public data there would be nothing left to protect: every shareholder and percentage would be on show. See `_score` in `contracts/LookThrough.sol`.

**Confidentiality design: what stays encrypted, and who can decrypt it?**
See the table in the README. Two choices matter most. The regulator can open only a person who reaches the limit; everyone else decrypts to zero. And each company must agree to each exact question, because repeating the check with different limits would reveal the numbers.

**Functionality: does it work end to end on BNB test network?**
`scripts/deploy.ts` deploys the contracts, runs the worked example and writes the transaction links to `docs/EVIDENCE.md`. If that file is missing, the public run has not happened yet.

**UX: does it make encrypted state feel simple?**
No wallet: open the live page, look at a finished case and try to break in. With a wallet: four transactions and one free signature, for three encrypted registers, locked money, the calculation, the payout and the regulator's view.

**Mainnet readiness: is the code clean, tested and documented?**
26 contract tests, including 60 random company structures compared with a separate plain calculator, plus browser tests that create the contracts from a wallet and run whole cases. Nine deliberate breaks were made while building; the tests now cover each one. Not audited. Before real use it needs an audit, verified companies and secretaries, a legal check of the ownership rule in each country, and a deployment with `sandbox` off.
