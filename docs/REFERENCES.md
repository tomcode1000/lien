# References

## The problem: invoices financed more than once

- GTR, *First Brands faces investigation into double financing of receivables, inventory* (2025): https://www.gtreview.com/news/americas/first-brands-faces-investigation-into-double-financing-of-receivables-inventory/
- American Bar Association, Business Law Today, *First Brands: How to Avoid Being Two-Timed by Your Collateral* (Feb 2026): https://www.americanbar.org/groups/business_law/resources/business-law-today/2026-february/first-brands-avoid-being-two-timed-by-collateral
- Fortune, *First Brands bankruptcy: founder allegations* (Nov 2025): https://fortune.com/2025/11/05/first-brands-bankruptcy-founder-allegations-patrick-james/
- Factoring magazine, *Jefferies' Point Bonita Capital faces $715 million risk after First Brands bankruptcy*: https://magazine.factoring.org/news/jefferies-point-bonita-capital-faces-715-million-risk-after-first-brands-bankruptcy
- GTR, *Invoice registries key to fighting "damaging" trade finance fraud, ITFA says*: https://www.gtreview.com/news/global/invoice-registries-key-to-fighting-damaging-trade-finance-fraud-itfa-says/
- Trade Finance Global, *MonetaGo partners with SWIFT to create first ever global solution to duplicate financing fraud*: https://www.tradefinanceglobal.com/wire/monetago-partners-with-swift-create-first-ever-global-solution-to-duplicate-financing-fraud
- GLEIF, MonetaGo use case (invoice fingerprints keyed on LEIs): https://www.gleif.org/lei-solutions/featuring-the-lei/global-value-chains/2024-12-02_monetago-usecase-pay_v1.0_final_approved.pdf

Allegations about First Brands are allegations reported by these sources, not findings.

## Post-quantum signatures on QoreChain

- EVM precompiles (`pqcVerify` 0x…0a01, `pqcKeyStatus` 0x…0a02, network status): https://docs.qorechain.io/developer-guide/evm-precompiles
- EVM authorisation window reference: https://docs.qorechain.io/developer-guide/evm-window-reference
- How a post-quantum key is bound to an account (recovery codes, proof of possession): https://docs.qorechain.io/build-before-qday/key-binding
- QoreSign message signing v1 (the `qorechain-msg-v1|<chain id>|` prefix): https://docs.qorechain.io/qoresign/spec/message-signing-v1
- QoreX dApp integration (`signArbitrary`): https://docs.qorechain.io/qorex/dapp-integration
- Contract Auditor (QCAI): https://docs.qorechain.io/dashboard/contract-auditor
- NIST FIPS 204 (ML-DSA): https://csrc.nist.gov/pubs/fips/204/final

## Quantum risk to signatures

- OpenZeppelin, *A practical guide to quantum risk in blockchain* (Apr 2026): https://www.openzeppelin.com/news/a-practical-guide-to-quantum-risk-in-blockchain
- Project Eleven, *Quantum attack vectors in Ethereum*: https://www.projecteleven.com/blog/quantum-attack-vectors-in-ethereum
- Fireblocks, ML-DSA-44 verification on today's EVM at about 1.23M gas (for comparison with QoreChain's precompile): https://www.fireblocks.com/blog/post-quantum-signatures-ethereum-cheaper-gas
