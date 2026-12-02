import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { keccak256, parseEther, toHex } from "viem";

import { BOND, ITEM, ITEM2, PRICE, SETTLE_DELAY, EXIT_DELAY, sellerKey, setup } from "./fixture.js";

describe("FramedMarket: held payments make double-selling a loss", () => {
  it("a seller cannot hold more unsettled sales than the bond", async () => {
    const { market, seller, buyerA, sale, openStall, viem } = await setup();
    await openStall(); // bond 10, ITEM listed at 2
    // List five more items at 2 each: 6 x 2 = 12 > 10.
    const items = [1, 2, 3, 4, 5].map((n) => keccak256(toHex(`extra-${n}`)));
    for (const it of items) await market.write.list([it, PRICE, "x"], { account: seller.account });
    const all = [ITEM, ...items];
    for (const it of all.slice(0, 5)) {
      const s = await sale(sellerKey, seller.account.address, buyerA.account.address, it);
      await market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: buyerA.account });
    }
    assert.equal(await market.read.exposure([seller.account.address]), BOND);
    const sixth = await sale(sellerKey, seller.account.address, buyerA.account.address, all[5]);
    await viem.assertions.revertWithCustomError(
      market.write.buy([seller.account.address, sixth, sellerKey.publicKey], { value: PRICE, account: buyerA.account }),
      market,
      "OverExposed",
    );
  });

  it("the five-buyer scam: selling one ticket to five people collects nothing and loses the bond", async () => {
    const { viem, market, seller, buyerA, buyerB, attacker, outsider, sale, openStall } = await setup();
    await openStall();
    const wallets = await viem.getWalletClients();
    const buyers = [buyerA, buyerB, attacker, outsider, wallets[5]];
    // Buyer 1 buys; buyer 2's purchase proves the double sale; buyers 3-5 are turned away.
    const s1 = await sale(sellerKey, seller.account.address, buyers[0].account.address);
    await market.write.buy([seller.account.address, s1, sellerKey.publicKey], { value: PRICE, account: buyers[0].account });
    const s2 = await sale(sellerKey, seller.account.address, buyers[1].account.address);
    await market.write.buy([seller.account.address, s2, sellerKey.publicKey], { value: PRICE, account: buyers[1].account });
    for (const b of buyers.slice(2)) {
      const s = await sale(sellerKey, seller.account.address, b.account.address);
      await viem.assertions.revertWithCustomError(
        market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: b.account }),
        market,
        "StallClosed",
      );
    }
    // Buyer 1 gets the payment back too.
    await market.write.reclaim([seller.account.address, ITEM], { account: buyers[0].account });
    assert.equal(await market.read.earnings([seller.account.address]), 0n, "the cheat earns nothing");
    assert.equal(await market.read.exposure([seller.account.address]), 0n);
    assert.equal(await market.read.credit([buyers[0].account.address]), parseEther("4") + PRICE);
    assert.equal(await market.read.credit([buyers[1].account.address]), parseEther("4") + PRICE);
  });

  it("the buyer's confirmation releases the payment to the seller", async () => {
    const { market, seller, buyerA, sale, openStall, viem } = await setup();
    await openStall();
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address);
    await market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: buyerA.account });
    await viem.assertions.emitWithArgs(
      market.write.confirmReceived([seller.account.address, ITEM], { account: buyerA.account }),
      market,
      "Settled",
      [seller.account.address, ITEM, buyerA.account.address, PRICE],
    );
    assert.equal(await market.read.earnings([seller.account.address]), PRICE);
    assert.equal(await market.read.exposure([seller.account.address]), 0n);
  });

  it("only the buyer can confirm, and only once", async () => {
    const { market, seller, buyerA, outsider, sale, openStall, viem } = await setup();
    await openStall();
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address);
    await market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: buyerA.account });
    await viem.assertions.revertWithCustomError(
      market.write.confirmReceived([seller.account.address, ITEM], { account: seller.account }),
      market,
      "NotABuyer",
    );
    await viem.assertions.revertWithCustomError(
      market.write.confirmReceived([seller.account.address, ITEM], { account: outsider.account }),
      market,
      "NotABuyer",
    );
    await market.write.confirmReceived([seller.account.address, ITEM], { account: buyerA.account });
    await viem.assertions.revertWithCustomError(
      market.write.confirmReceived([seller.account.address, ITEM], { account: buyerA.account }),
      market,
      "AlreadySettled",
    );
  });

  it("a silent buyer: anyone can release the payment after the settle delay, not before", async () => {
    const { market, seller, buyerA, outsider, sale, openStall, networkHelpers, viem } = await setup();
    await openStall();
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address);
    await market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: buyerA.account });
    await viem.assertions.revertWithCustomError(
      market.write.settle([seller.account.address, ITEM], { account: outsider.account }),
      market,
      "NotYet",
    );
    await networkHelpers.time.increase(SETTLE_DELAY);
    await market.write.settle([seller.account.address, ITEM], { account: outsider.account });
    assert.equal(await market.read.earnings([seller.account.address]), PRICE);
  });

  it("settling an unsold item reverts", async () => {
    const { market, seller, openStall, viem } = await setup();
    await openStall();
    await viem.assertions.revertWithCustomError(market.write.settle([seller.account.address, ITEM2]), market, "NotSold");
  });

  it("a proven cheat's held payments cannot be released to them, even after the delay", async () => {
    const { market, seller, buyerA, buyerB, sale, openStall, networkHelpers, viem } = await setup();
    await openStall();
    await market.write.list([ITEM2, PRICE, "phone"], { account: seller.account });
    const honest = await sale(sellerKey, seller.account.address, buyerB.account.address, ITEM2);
    await market.write.buy([seller.account.address, honest, sellerKey.publicKey], { value: PRICE, account: buyerB.account });
    const a = await sale(sellerKey, seller.account.address, buyerA.account.address);
    const b = await sale(sellerKey, seller.account.address, buyerB.account.address);
    await market.write.proveDoubleSale([seller.account.address, a, b, sellerKey.publicKey], { account: buyerA.account });
    await networkHelpers.time.increase(SETTLE_DELAY);
    await viem.assertions.revertWithCustomError(market.write.settle([seller.account.address, ITEM2]), market, "StallClosed");
    await viem.assertions.revertWithCustomError(
      market.write.confirmReceived([seller.account.address, ITEM2], { account: buyerB.account }),
      market,
      "StallClosed",
    );
    // The buyer of the other item gets their money back instead.
    await market.write.reclaim([seller.account.address, ITEM2], { account: buyerB.account });
    assert.equal(await market.read.exposure([seller.account.address]), 0n);
  });

  it("reclaim is only for a proven cheat's buyers, and only once", async () => {
    const { market, seller, buyerA, buyerB, outsider, sale, openStall, viem } = await setup();
    await openStall();
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address);
    await market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: buyerA.account });
    await viem.assertions.revertWithCustomError(
      market.write.reclaim([seller.account.address, ITEM], { account: buyerA.account }),
      market,
      "StallNotForfeited",
    );
    const b = await sale(sellerKey, seller.account.address, buyerB.account.address);
    await market.write.buy([seller.account.address, b, sellerKey.publicKey], { value: PRICE, account: buyerB.account });
    await viem.assertions.revertWithCustomError(
      market.write.reclaim([seller.account.address, ITEM], { account: outsider.account }),
      market,
      "NotABuyer",
    );
    await market.write.reclaim([seller.account.address, ITEM], { account: buyerA.account });
    await viem.assertions.revertWithCustomError(
      market.write.reclaim([seller.account.address, ITEM], { account: buyerA.account }),
      market,
      "AlreadySettled",
    );
  });

  it("a seller cannot leave while sales are unsettled", async () => {
    const { market, seller, buyerA, outsider, sale, sign, openStall, networkHelpers, viem } = await setup();
    await openStall();
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address);
    await market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: buyerA.account });
    const sig = await sign(sellerKey, await market.read.exitMessage([seller.account.address, outsider.account.address, 0n]));
    await market.write.requestExit([outsider.account.address, sellerKey.publicKey, sig], { account: seller.account });
    await networkHelpers.time.increase(EXIT_DELAY);
    await viem.assertions.revertWithCustomError(market.write.finalizeExit([seller.account.address]), market, "SalesOpen");
    await market.write.confirmReceived([seller.account.address, ITEM], { account: buyerA.account });
    await market.write.finalizeExit([seller.account.address]);
  });
});
