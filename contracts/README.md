# Lien contracts

Hardhat 3 project, scaffolded with `npx create-qorechain-dapp contracts -t hardhat --network testnet`
(the starter's `Counter` was replaced by Lien's contracts; `scripts/window.ts` is the starter's
EVM window helper, kept as generated).

| Contract | What it is |
|---|---|
| [`LienRegistry.sol`](contracts/LienRegistry.sol) | The registry: deposits, ML-DSA-87 pledges and confirmations checked with `pqcVerify`, keys from `pqcKeyStatus`, one financing per invoice fingerprint, held advances, deposit forfeit |
| [`LienText.sol`](contracts/LienText.sol) | Helpers that build the readable text people sign |
| [`ClassicLien.sol`](contracts/ClassicLien.sol) | Control group: the same double-pledge rule with ECDSA pledges, to show what Q-Day breaks |
| [`test/MockPqc.sol`](contracts/test/MockPqc.sol) | Local stand-ins for the precompiles (Hardhat's chain has none) |

## Commands

```sh
npm ci
npm test          # 69 tests, real ML-DSA-87 signatures
npm run demo      # the four acts in one minute, local chain, no wallet
npm run eval      # 150 cases per registry -> ../docs/runs/<date>-eval.json
```

Testnet (needs test QOR, see [`scripts/live.ts`](scripts/live.ts)):

```sh
npx tsx scripts/live.ts keys       # throwaway accounts in keys/ (git-ignored)
# send ~15 test QOR to the printed supplier address, then:
npx tsx scripts/live.ts fund
npx tsx scripts/live.ts register
npx tsx scripts/live.ts deploy
npx tsx scripts/live.ts windows    # each account's EVM window, scoped to the two contracts
npx tsx scripts/live.ts demo       # -> ../docs/runs/<date>-live-demo.json
```

| Network | EVM chain id | RPC |
| --- | --- | --- |
| Testnet (`qorechain-diana`) | 9800 | `https://evm-testnet.qore.host` |
