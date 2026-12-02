# Evaluation: can Lien be fooled?

`npm run eval` (in `contracts/`) runs 150 cases against each registry on Hardhat's chain and
writes [`runs/2026-12-02-eval.json`](runs/2026-12-02-eval.json). CI runs it on every push.

## Headline

| | ECDSA pledges (control) | Lien (ML-DSA-87) |
|---|---|---|
| **Local, 1,000 rounds** ([record](runs/2026-12-02-eval-1000.json)): honest suppliers framed | 1,000 / 1,000 | **0 / 1,000** |
| Fake invoices funded | 1,000 / 1,000 (no customer check) | **0 / 1,000** |
| Real double pledges caught | 1,000 / 1,000 | **1,000 / 1,000** |
| **Live testnet, QoreChain's real `pqcVerify`** ([record](runs/2026-12-02-live-fuzz.json)): forged or fake accepted | n/a | **0 / 500** |
| Live: real pledges and financings accepted (controls) | n/a | **100 / 100** |

The 1,000-round run adds random mutations of real signatures (one byte flipped, truncated, extra bytes) to the forgeries below; run it with `EVAL_N=1000 npm run eval`. CI runs the 50-round version on every push.

**Live testnet attack** ([`scripts/live-fuzz.ts`](../contracts/scripts/live-fuzz.ts)): 600 attempts sent as `eth_call` to the deployed registry `0xc8b0…8f33`, so QoreChain's own precompiles judge every signature and nothing is mined. Nine forgery types and two fake-invoice types, 50 each, plus 50 real double pledges and 50 real financings as controls. Every forgery was answered `BadSignature`, except "the attacker passes their own public key", answered `WrongKey`. Every control was accepted, so the check is not simply refusing everything.

**A bug we found in our own harness.** The first 1,000-round run reported 1 framing and 1 fake accepted on Lien ([kept here](runs/2026-12-02-eval-1000-v1-key-collision.json)). Both were test-key collisions: keys were made from one seed byte, which wraps at 256, so in round 250 the "honest supplier" got the attacker's key and in round 761 the customer's key. Those "forgeries" were therefore genuine signatures, and the contract was right to accept them. Keys now come from a unique 32-byte seed each, and the re-run above is clean.

## The original 50-round run

| 50 cases each | ClassicLien (ECDSA pledges, control group) | LienRegistry (ML-DSA-87) |
|---|---|---|
| **A. Honest suppliers framed** by forged pledges (lower is better) | **50 / 50** | **0 / 50** |
| **B. Fake invoices funded** (lower is better) | 50 / 50 (it has no customer check) | **0 / 50** |
| **C. Real double pledges caught** (higher is better) | 50 / 50 | **50 / 50** |

Lien loses nothing in catching real fraud (C) and removes both kinds of false money movement (A, B).

## Threat model

The attacker holds:

- the honest supplier's **ECDSA private key**: what a quantum computer recovers from the public key every account exposes when it sends a transaction;
- their own ML-DSA-87 key;
- copies of every real pledge and confirmation ever signed.

They do **not** hold the supplier's or the customer's ML-DSA-87 secret key.

## The cases

**A. Framing an honest supplier** (proveDoublePledge with forged evidence)

| Forgery | Cases | Succeeded on Lien |
|---|---|---|
| Attacker's own ML-DSA key on both pledges | 8 | 0 |
| One real pledge + one signed by the attacker's key | 7 | 0 |
| Real pledge with the lender rewritten | 7 | 0 |
| Real pledge with the advance rewritten | 7 | 0 |
| Real pledges signed for another registry | 7 | 0 |
| Real pledges signed for another chain (`qorechain-vladi` prefix) | 7 | 0 |
| Pledges signed with a key registered after the deposit | 7 | 0 |

On ClassicLien, every case is the simplest one: two pledges signed with the recovered ECDSA key. All 50 take the deposit.

**B. Fake invoices** (fund with a real supplier pledge but no genuine customer confirmation)

| Fake | Cases | Funded on Lien |
|---|---|---|
| No confirmation | 10 | 0 |
| Confirmation signed by the supplier's own key | 10 | 0 |
| Confirmation from the attacker's ML-DSA key | 10 | 0 |
| A real confirmation of a different invoice | 10 | 0 |
| A "customer" account with no registered key | 10 | 0 |

**C. Real double pledges**: 25 caught when the second lender funds (refunded in the same transaction), 25 proven from two off-chain pledges.

## Limits

- Signatures are real ML-DSA-87 (noble post-quantum, FIPS 204) over the exact bytes QoreX
  signs. Hardhat's chain has no QoreChain precompiles, so a stand-in at `0x…0a01` accepts
  exactly the (key, signature, message) triples noble's verifier accepts. The
  [live testnet run](runs/2026-12-02-live-demo.json) repeats one case of A, B and C against
  the real precompile, with the same outcome.
- The cases are written by us. They cover the forgeries we could think of, not every
  possible one; the [tests](../contracts/test) cover the remaining rules one by one.
- "Recovering the ECDSA key" is simulated by using the demo key directly. No quantum computer was involved.
