# Lien: an invoice can be financed once

![Lien: finance an invoice once](docs/assets/cover.png)

[![CI](https://github.com/tomcode1000/lien/actions/workflows/ci.yml/badge.svg)](https://github.com/tomcode1000/lien/actions/workflows/ci.yml)
[![CodeQL](https://github.com/tomcode1000/lien/actions/workflows/codeql.yml/badge.svg)](https://github.com/tomcode1000/lien/actions/workflows/codeql.yml)
[![tests](https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/tomcode1000/lien/master/docs/assets/test-summary.json)](docs/assets/test-summary.json)
![track](https://img.shields.io/badge/Build%20Before%20Q--Day-Post--Quantum%20dApp-3D36C9)
![QoreChain](https://img.shields.io/badge/QoreChain-pqcVerify%20%C2%B7%20pqcKeyStatus%20%C2%B7%20EVM%20windows%20%C2%B7%20QoreX-111827)
![network](https://img.shields.io/badge/live%20on-diana%20testnet%20(9800)-2e7d32)

**Website:** [https://tomcode1000.github.io/lien/](https://tomcode1000.github.io/lien/) · **The app:** [https://tomcode1000.github.io/lien/#/app](https://tomcode1000.github.io/lien/#/app) · **Demo video:** link added at submission · **Live on testnet:** [`LienRegistry` 0xc8b0…8f33](https://explore.qore.network/address/0xc8b0bf68cd9e7441c075744fc84afc63ff298f33?network=testnet) · **Try it in one minute:** `cd contracts && npm ci && npm run demo`

Built for [Build Before Q-Day](https://build.qorechain.io/), Post-Quantum dApp track.

**Lenders lose millions to invoices that are fake or financed twice.** With Lien, a lender's money moves only when the chain sees three things in the same transaction:

1. **The supplier pledged the invoice** to this lender (ML-DSA-87 signature)
2. **The customer confirmed** they owe it (ML-DSA-87 signature)
3. **No one financed it before** (its fingerprint is not in the registry)

Pledge the same invoice twice and the second lender is refunded on the spot, paid from your deposit. Signatures are post-quantum and checked on QoreChain, so a stolen classical key can't forge a pledge or frame an honest supplier.

## For judges: every claim, with its evidence

| Claim | Evidence |
|---|---|
| A lender's advance is accepted only with the supplier's ML-DSA-87 pledge, the customer's ML-DSA-87 confirmation and a never-financed invoice, all in one transaction | [`LienRegistry.fund`](contracts/contracts/LienRegistry.sol); live: [funding tx](https://explore.qore.network/tx/0xb6ad1597b6ae745198e1755b411b5b07974a65b56b5fb6191175d7f4bf1efe50?network=testnet) |
| A **fake invoice** (confirmed by the supplier's own key instead of the customer's) is refused on chain | Live: [refused tx, `BadSignature`](https://explore.qore.network/tx/0x5e7482547f533581227d8a3c4834e8001369b1aa157f63a1a7eae8c6670e4fef?network=testnet); eval: **0 of 1,000** fake invoices funded; live attack on the real `pqcVerify`: **0 of 500** forged or fake accepted ([record](docs/runs/2026-12-02-live-fuzz.json)) |
| A **double pledge** is caught: the second lender is refunded in the same transaction and the supplier's deposit pays both lenders | Live: [second funding proves it](https://explore.qore.network/tx/0x3d9a0e8e81f3f53e7d27ebaade6daba8ed5362150ec07a9e8ac716c4309e5a25?network=testnet), [lender A reclaims](https://explore.qore.network/tx/0x9f630461d89c7ce159cc2464030dfb031cc5a0673a56f3876ea845ecdf51828d?network=testnet); eval: **1,000 of 1,000** caught |
| **Q-Day:** with ECDSA pledges, whoever recovers a supplier's key frames them and takes their deposit; with Lien's ML-DSA-87 pledges, the same forgery fails | Live: [ClassicLien loses the deposit](https://explore.qore.network/tx/0xac8420c6c9adae3a446ffe383b2b1080e9454ddabcefefa1a7283775ac46ac0b?network=testnet), [LienRegistry refuses](https://explore.qore.network/tx/0x86a94f37552801cf67085e5877fde44d978fe2c858128f96542def7b52b6ec04?network=testnet); eval: ECDSA **1,000 of 1,000** honest suppliers framed, Lien **0 of 1,000** ([EVAL.md](docs/EVAL.md)) |
| Signatures are checked on chain by QoreChain's `pqcVerify` precompile, against keys read with `pqcKeyStatus` (registered **and** possession-proven), never keys the caller supplies | [`_verify`, `_provenKey`](contracts/contracts/LienRegistry.sol); tests "refuses a key without proof of possession", "refuses a public key other than the one pinned" |
| What people sign is readable text in the exact QoreX `signArbitrary` format, bound to this registry and this chain | [`pledgeText`, `confirmText`, `signedBytes`](contracts/contracts/LienRegistry.sol); tests "...signed for another registry", "...for another chain (prefix binding)" |
| Every account's EVM window is **scoped** to the two contracts; a transfer anywhere else is refused by the chain | [`scripts/live.ts windows`](contracts/scripts/live.ts); live run step 8 in [the run record](docs/runs/2026-12-02-live-demo.json) |
| Demo accounts keep their ML-DSA-87 key in a **separate recovery code**, so a leaked private key alone gives no post-quantum key | [`scripts/live.ts`](contracts/scripts/live.ts) (`unifiedAccountFromSeed` with a `QRC1` code) |
| Two-stage QCAI audit, every finding answered with a fix or a test | [AUDIT.md](docs/AUDIT.md), [Stage 1 report](docs/audit/2026-12-02-stage1-qcai.pdf) |
| Tests for every rule, money path and failure path; CI and CodeQL on every push | [Test index: every test by claim, with line links](docs/TESTS.md), [`contracts/test/`](contracts/test), [CI](.github/workflows/ci.yml), [CodeQL](.github/workflows/codeql.yml) |
| The app's whole pledge → confirm → fund flow works against the live chain, using the app's own code; a tampered link is refused | [`contracts/scripts/web-flow-check.ts`](contracts/scripts/web-flow-check.ts) (`npx tsx scripts/web-flow-check.ts`, 8 checks) |
| The official starter is used and kept as generated | [`apps/web`](apps/web) (`create-qorechain-dapp -t viem-wagmi`), [`contracts`](contracts) (`create-qorechain-dapp -t hardhat`) |

## Try it

| You have | Do this | What you see |
|---|---|---|
| 10 seconds | Open [the website](https://tomcode1000.github.io/lien/) | The hero checks INV-4472 live; the checker, the measured results and the testnet run, each linked to its transaction |
| 1 minute, no wallet | Open [the app](https://tomcode1000.github.io/lien/#/app) | The registry dashboard read live from the chain, and **Check an invoice** |
| QoreX on Testnet | In the app: **Pledge** (supplier) → send the link → **Confirm** (customer) → send the link → **Fund** (lender) | A real financing on the testnet, every signature checked by `pqcVerify` |
| 1 minute, Node 20+ | `cd contracts && npm ci && npm run demo` | The four acts below, on a local chain with real ML-DSA-87 signatures. No wallet, no tokens |
| 5 minutes | `npm test`, then `npm run eval` | 69 tests, then 150 attack and fraud cases per registry (`EVAL_N=1000` for 3,000) |
| Test QOR, 10 minutes | `npx tsx scripts/live-fuzz.ts run 50` | 600 forgeries and controls against the live registry, judged by QoreChain's real `pqcVerify` |
| Test QOR | `npx tsx scripts/live.ts keys` → fund the printed supplier → `fund`, `register`, `deploy`, `windows`, `demo` | The same run on the diana testnet, saved to `docs/runs/` |

## The four acts

1. **An honest invoice is financed.** The supplier signs *"I pledge invoice INV-4471 ... to lender A, advance 1 QOR"*. The customer signs *"I confirm I owe invoice INV-4471"*. Lender A funds it; the advance is held briefly so an earlier lender could still object, then released.
2. **A fake invoice is refused.** The "confirmation" was signed by the supplier, not the customer: `BadSignature`, no money moves.
3. **Q-Day.** An attacker has recovered the supplier's ECDSA key, as a quantum computer could from the public key every sender exposes. On `ClassicLien`, where pledges are ECDSA, two forged pledges take the honest supplier's deposit. On `LienRegistry` the same attack fails: the attacker cannot produce the supplier's ML-DSA-87 signature.
4. **A real double pledge is caught.** The supplier pledges INV-4472 to two lenders. The second funding is refunded on the spot, the deposit is split between both lenders (20% burned so self-reporting never pays), and the first lender gets the held advance back. The supplier collects nothing.

## Who it is for

- **Lenders who advance cash against invoices** (factoring funds, fintech lenders, trade-finance desks). Today each one sits in its own silo and cannot see that an invoice was already financed elsewhere; the collapse of First Brands in 2025, investigated for receivables financed more than once, is the expensive version of that blind spot ([sources](docs/REFERENCES.md)).
- **Honest small suppliers**, whose posted deposit and clean record let lenders trust them faster.

Existing duplicate-financing registries are closed services for member banks. Lien is an open registry any lender can check, with evidence that stays valid after Q-Day.

## Using the app

The [app](https://tomcode1000.github.io/lien/#/app) has one page per person. Links carry the invoice and its signatures, so nothing is stored on a server.

| Who | Page | What they do |
|---|---|---|
| Supplier | **Pledge** | Post a deposit once. Enter the invoice, the customer and the lender, sign the pledge in QoreX, send the link to the customer |
| Customer | **Confirm** | Read the invoice, sign "I owe this" in QoreX, send the link to the lender |
| Lender | **Fund** | The page runs every check (deposit, both signatures, customer's key, never financed). All green: fund the advance |
| Anyone | **Check an invoice**, **Registry** | Look up any invoice's fingerprint; see every financing and caught double pledge, read live from the chain |

## How it works

```
supplier ──ML-DSA-87 pledge──┐
customer ──ML-DSA-87 confirm─┼──► lender calls fund(...) with the advance
                             │        │ pqcKeyStatus: supplier key = pinned, customer key registered + proven
                             │        │ pqcVerify ×2 over "qorechain-msg-v1|qorechain-diana|<readable text>"
                             │        │ fingerprint = hash(customer, number, amount, due date)
                             │        ├─ never financed → record it, hold the advance
                             │        └─ financed by another lender → refund, forfeit the deposit
```

- **Fingerprint, not the invoice.** The chain stores only a hash of the customer, invoice number, amount and due date. Lenders compute it from the invoice they are shown.
- **Held advances.** An advance is held for a short period (10 minutes on testnet) so a lender holding an earlier signed pledge can prove it. The lender can release early.
- **Money leaves a supplier only by ML-DSA-87 signature.** Earnings payouts and closing the account name the recipient in a signed message; a stolen classical key cannot redirect them.
- **Fails closed.** An inactive or misbehaving precompile is treated as a failure, never as "valid".

## What is live, and what is not

- **Live on the diana testnet:** both contracts, five accounts with registered ML-DSA-87 keys, scoped EVM windows, and the whole four-act run ([record](docs/runs/2026-12-02-live-demo.json); the first run, before the audit fix, is kept as [v1](docs/runs/2026-12-02-live-demo-v1-pre-audit.json)).
- **Simulated:** the people. Supplier, customer, lenders and attacker are our own test accounts, and the "recovered ECDSA key" is simply the demo supplier's key. Invoices are made up.
- **Local:** `npm test`, `npm run demo` and `npm run eval` run on Hardhat's chain, where a stand-in at `0x…0a01` accepts exactly what the noble ML-DSA-87 verifier accepts. The signatures are real; the live run uses the real precompile.
- **Not covered:** a supplier who simply never delivers, or a customer who later disputes a confirmed invoice. Those are credit risk, not double financing. A double pledge made with cash outside the contract is still proven (`proveDoublePledge`), but only the deposit backs it.

## Track requirements (Post-Quantum dApp)

| Requirement | Where |
|---|---|
| EVM dApp whose sensitive actions receive post-quantum protection | Pledges, confirmations, slashing, payouts and account closing all need ML-DSA-87 ([AUDIT.md](docs/AUDIT.md#where-the-post-quantum-checks-are)) |
| Scoped EVM window | Every account's window lists only `LienRegistry` and `ClassicLien` as targets |
| `pqcVerify` | `_verify` in `LienRegistry.sol` |
| Two-stage QCAI audit | [AUDIT.md](docs/AUDIT.md) |
| Foundry or Hardhat tests | Hardhat 3, [`contracts/test/`](contracts/test) |

## Repository

```
contracts/            Hardhat 3 project (create-qorechain-dapp -t hardhat)
  contracts/          LienRegistry.sol, LienText.sol, ClassicLien.sol (control group), test/MockPqc.sol
  test/               LienRegistry.ts, ClassicLien.ts, AuditRegressions.ts
  eval/run-eval.ts    150 cases per registry
  scripts/            demo-local.ts, live.ts (testnet run), live-fuzz.ts (attack the live registry),
                      web-flow-check.ts (the app's flow on the live chain), send.ts, treasury.ts, sweep.ts
apps/web/             Website and the app (create-qorechain-dapp -t viem-wagmi)
  src/App.tsx         landing page: hero, checker, measured results, testnet run
  src/LienApp.tsx     the app (#/app): registry, check, pledge, confirm, fund
  src/lien.ts         chain reads, invoice fingerprint, QoreX signing, shareable links
docs/                 AUDIT.md, EVAL.md, REFERENCES.md, audit/, runs/, assets/
```

## Credits

Built on QoreChain's kits: `create-qorechain-dapp` (hardhat and viem-wagmi templates), `@qorechain/sdk` and `@qorechain/evm` (accounts, key registration, hybrid signing, EVM windows). ML-DSA-87 signing in scripts and tests uses [`@noble/post-quantum`](https://github.com/paulmillr/noble-post-quantum). Also Hardhat, viem and cosmjs. AI assistance is described in [AI_USAGE.md](AI_USAGE.md).

Testnet only. Test QOR has no value. Not audited by humans: do not use with real funds.

MIT licence.
