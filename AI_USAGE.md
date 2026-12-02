# How AI was used to build Lien

Lien was built by one person working with an AI coding assistant (Anthropic's Claude, in Claude Code).

## What the AI did

- **Research.** Read the fest rules, every category, and all 302 public project pages to find
  what was already built; read the QoreChain docs (precompiles, EVM windows, key binding,
  QoreX message signing); and checked facts live against the testnet (for example, that
  `pqcVerify` accepts a real ML-DSA-87 signature and rejects a forged one, by `eth_call`).
- **Idea selection.** Proposed and killed several ideas against the track's wording and the
  existing entries; the human chose invoice financing with a customer confirmation.
- **Code.** Wrote the contracts, tests, evaluation, local demo and testnet scripts, under the
  human's direction and review.
- **Audit.** Ran the QCAI audit in the human's browser, then mapped each finding to a fix or a
  regression test (see [docs/AUDIT.md](docs/AUDIT.md)).
- **Documentation.** Drafted the README and docs.

## What the AI did not do

- It did not hold or type any real credential. Demo accounts are throwaway testnet keys created
  by the scripts and stored only in the git-ignored `contracts/keys/`.
- It did not sign anything for the human's own wallet.

## How the output was checked

- 69 automated tests with real ML-DSA-87 signatures, run in CI on every push.
- A 150-case evaluation per registry ([docs/EVAL.md](docs/EVAL.md)).
- A recorded run on the diana testnet against the real precompiles ([docs/runs/](docs/runs)).
- QCAI, QoreChain's own AI auditor, as a second, independent AI review.
