# QCAI audit: how every finding was handled

The Post-Quantum dApp track asks for a two-stage audit with the dashboard's
[Contract Auditor](https://dashboard.qorechain.io/audit) (QCAI): audit, work through every
finding, audit again.

| Stage | Date | Contract | Setting | Result | Report |
|---|---|---|---|---|---|
| 1 | 2 Dec 2026 | `LienRegistry` (flattened with `LienText`) | Ethereum (EVM/Solidity) | Score 72, risk Medium, 5 findings | [2026-12-02-stage1-qcai.pdf](audit/2026-12-02-stage1-qcai.pdf) |
| 2 | 2 Dec 2026 | `LienRegistry` after the fixes below ([source sent](audit/LienRegistry.flat.sol)) | Ethereum (EVM/Solidity) | see report | added when the run completes |

"Quantum safe: Not scored" is expected: the readiness rating exists only for the CosmWasm
setting today, and on the EVM the post-quantum check is done by the chain's precompiles
(see [Where the post-quantum checks are](#where-the-post-quantum-checks-are)).

## Stage 1 findings

| # | Severity | Finding (QCAI's words, shortened) | What we did | Evidence |
|---|---|---|---|---|
| 1 | High | `finalizeExit` and `payEarnings` are missing access control | **Not a vulnerability; by design, now tested.** Neither function trusts the caller. `finalizeExit` can only pay the address the supplier named in an ML-DSA-87-signed exit request, after the exit delay and with no advances held. `payEarnings` needs the supplier's ML-DSA-87 signature over recipient, amount and nonce. Letting anyone submit is deliberate: a relayer or the lender can finish the job, and a stolen classical key gains nothing. | `AuditRegressions.ts`: "a stranger calling finalizeExit can only send the deposit to the address the supplier signed", "a stranger calling payEarnings without the supplier's ML-DSA-87 signature is refused"; `LienRegistry.ts`: "an exit signed by another key, or redirected, is refused", "earnings go only where the supplier's ML-DSA-87 signature says, and cannot be replayed" |
| 2 | Medium | Precision loss in `_forfeit` when `dep - burned` is odd | **Not a vulnerability; tested.** The second lender receives `dep - burned - each`, so the remainder is never lost: burned + both shares equals the deposit to the wei, and the shares differ by at most 1 wei. | `AuditRegressions.ts`: "an odd deposit is split with no wei lost: burned + both shares == deposit" |
| 3 | Medium | Precompile return values not fully validated | **Fixed.** `_verify` now requires exactly one 32-byte word and accepts only 0 or 1: any other answer (empty, two words, the number 2) is `PrecompileInactive`, so a misbehaving or inactive precompile fails closed. `_provenKey` already required registered, possession-proven, algorithm 1 and a 2,592-byte key. | Commit "Fix QCAI finding 3"; `AuditRegressions.ts`: "fails closed when pqcVerify answers two words instead of one bool", "... the number 2 instead of a bool"; `LienRegistry.ts`: "fails closed when the verify precompile is not active", "refuses a key of the wrong length" |
| 4 | Low | Mappings grow without bound | **No change needed.** No code iterates over a mapping; every access is a single keyed read or write with constant gas, so growth never makes later calls more expensive. One `Financing` entry per financed invoice is the registry's purpose. | Code review: no loops over storage in `LienRegistry.sol` |
| 5 | Info | `proveDoublePledge` can be front-run | **Already prevented; tested.** Only one of the two lenders named in the pledges can submit the proof (`NotTheLender`), so a copy taken from the mempool is useless to anyone else. | `AuditRegressions.ts`: "a copied proof submitted by anyone but a named lender is refused"; `LienRegistry.ts`: "only a named lender can submit the proof (no copying it from the mempool)" |

## Where the post-quantum checks are

| Call | Precompile | What it protects | Tests |
|---|---|---|---|
| `postDeposit` → `_provenKey(msg.sender)` | `pqcKeyStatus` (`0x…0a02`) | The supplier's ML-DSA-87 key is read from the chain (never from the caller), must be registered with proof of possession, algorithm 1, 2,592 bytes; its hash is pinned, so a later key change cannot rewrite evidence | "posts a deposit and pins...", "refuses a key without proof of possession", "a key changed on chain after the deposit cannot rewrite the evidence" |
| `fund` → `_verify(supplierKey, pledge)` | `pqcVerify` (`0x…0a01`) | The pledge names invoice, customer, supplier, lender, advance and this registry; it cannot be moved to another lender, amount, registry or chain | "refuses a real signature moved to a different lender or advance", "...another registry", "...another chain (prefix binding)" |
| `fund` → `_verify(_provenKey(debtor), confirmation)` | both | The customer's own key confirms the debt, so a fake invoice is refused | "refuses a FAKE invoice", "refuses a confirmation the supplier forged with their own key", "refuses an invoice whose 'customer' has no proven key on chain" |
| `proveDoublePledge` → two `_verify` | `pqcVerify` | Only two genuine pledges can take a deposit; forgeries cannot frame an honest supplier | "a forged double pledge (attacker's own ML-DSA key) is refused", "one real pledge plus one forged pledge is refused" |
| `requestExit`, `payEarnings` → `_verify` | `pqcVerify` | Money leaves a supplier only where their ML-DSA-87 signature says | see finding 1 |

The signed bytes are exactly what QoreX `signArbitrary` signs (QoreSign message-signing v1):
`"qorechain-msg-v1|" + chain id + "|" + text`, where the text is the readable message the
wallet shows. On the testnet, EVM transactions are further limited by each account's
EVM authorisation window, scoped to the two contracts (see the live run).

An automatic audit is not a human audit. This is a testnet project; do not use it with real funds.
