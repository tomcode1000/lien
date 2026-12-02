# Lien demo video: script

Target length 2:10 (limit 3:00). One voice, plain sentences. Every number on screen comes from
the repo: the live run is [docs/runs/2026-12-02-live-demo.json](../docs/runs/2026-12-02-live-demo.json),
the eval is [docs/EVAL.md](../docs/EVAL.md).

| # | Time | On screen | Voiceover |
|---|---|---|---|
| 1 | 0:00–0:10 | Site hero: the window types `INV-4472`, checks resolve, **Found**, verdict bar | "A supplier needs cash today, so it borrows against an invoice its customer will pay next month." |
| 2 | 0:10–0:22 | Slow push on the headline "Finance an invoice once." | "The fraud that sinks lenders is simple: the same invoice financed twice, or an invoice that was never real. In 2025 First Brands collapsed while investigators looked at receivables financed more than once." |
| 3 | 0:22–0:40 | The three-checks cards, rail filling | "Lien moves a lender's money only when the chain sees three things in one transaction. The supplier pledged the invoice to this lender. The customer confirmed they owe it. And no one financed it before." |
| 4 | 0:40–0:58 | Checker: click **INV-4471**, then **INV-4472**: "Pledged twice. Do not fund." | "Any lender can check an invoice before lending, with no wallet. This one was financed once. This one was pledged twice, and the supplier lost their deposit." |
| 5 | 0:58–1:20 | "It already ran on QoreChain": act 2, then act 4; click one ✓ and one ✕ to open the explorer | "This ran on the QoreChain testnet. A fake invoice, confirmed by the supplier instead of the customer, is refused on chain. A real double pledge: the second lender is refunded in the same transaction, and the deposit pays both lenders." |
| 6 | 1:20–1:45 | Act 3 (Q-Day) on the site, then the "Measured, not claimed" counters | "Why post-quantum? A quantum computer can recover an ECDSA key from its public key. With ECDSA pledges, an attacker forges two pledges and takes an honest supplier's deposit. We ran that live: the old version paid the attacker. Lien refused it, because every pledge is ML-DSA-87, checked on chain by QoreChain's pqcVerify. Over 150 cases, zero honest suppliers framed, zero fake invoices funded, every real double pledge caught." |
| 7 | 1:45–2:00 | Terminal: `npm run demo` scrolling the four acts; `npm test` → 69 passing | "You can run the whole story in a minute on your own machine, and every rule has a test: sixty-nine of them, plus a two-stage QCAI audit." |
| 8 | 2:00–2:10 | Cover image, then repo URL | "Lien. An invoice can be financed once." |

## Shot list

1. Site at 1440×900, dark, scrolled to top, page freshly loaded (the hero sequence plays once).
2. Explorer tabs ready: fake-invoice refusal `0x5e74…4fef`, double pledge `0x3d9a…5a25`, ClassicLien framing `0xac84…ac0b`, Lien refusal `0x86a9…ec04`.
3. Terminal in `contracts/`, font 16px, dark theme.

## What we say plainly (no overclaiming)

- The people in the run are our own test accounts, and the "recovered ECDSA key" is the demo key, used directly.
- Testnet only; test QOR has no value.
