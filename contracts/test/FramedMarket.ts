import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { keccak256, parseEther, zeroAddress } from "viem";

import { PQC_KEY_STATUS, PQC_VERIFY } from "./helpers.js";
import { BOND, PRICE, EXIT_DELAY, SETTLE_DELAY, ITEM, ITEM2, BURN, sellerKey, otherKey, rotatedKey, setup } from "./fixture.js";

describe("FramedMarket: opening a stall", () => {
  it("posts a bond and pins the seller's on-chain ML-DSA-87 key", async () => {
    const { market, seller, registerKey, viem } = await setup();
    await registerKey(seller.account.address, sellerKey);
    await viem.assertions.emitWithArgs(
      market.write.openStall({ value: BOND, account: seller.account }),
      market,
      "StallOpened",
      [seller.account.address, keccak256(sellerKey.publicKey), BOND],
    );
    const s = await market.read.stalls([seller.account.address]);
    assert.equal(s[0], keccak256(sellerKey.publicKey));
    assert.equal(s[1], BOND);
  });

  it("refuses a seller with no registered key", async () => {
    const { market, seller, viem } = await setup();
    await viem.assertions.revertWithCustomError(
      market.write.openStall({ value: BOND, account: seller.account }),
      market,
      "NoProvenPqcKey",
    );
  });

  it("refuses a key registered without proof of possession", async () => {
    const { market, seller, registerKey, viem } = await setup();
    await registerKey(seller.account.address, sellerKey, false);
    await viem.assertions.revertWithCustomError(
      market.write.openStall({ value: BOND, account: seller.account }),
      market,
      "NoProvenPqcKey",
    );
  });

  it("refuses a key of another algorithm", async () => {
    const { market, seller, registerKey, viem } = await setup();
    await registerKey(seller.account.address, sellerKey, true, 2);
    await viem.assertions.revertWithCustomError(
      market.write.openStall({ value: BOND, account: seller.account }),
      market,
      "NoProvenPqcKey",
    );
  });

  it("refuses a key of the wrong length", async () => {
    const { market, seller, keyStatus, viem } = await setup();
    await keyStatus.write.setKey([seller.account.address, true, 1, "0x1234", true]);
    await viem.assertions.revertWithCustomError(
      market.write.openStall({ value: BOND, account: seller.account }),
      market,
      "NoProvenPqcKey",
    );
  });

  it("refuses a bond below the minimum", async () => {
    const { market, seller, registerKey, viem } = await setup();
    await registerKey(seller.account.address, sellerKey);
    await viem.assertions.revertWithCustomError(
      market.write.openStall({ value: parseEther("0.5"), account: seller.account }),
      market,
      "BondTooSmall",
    );
  });

  it("refuses a second stall for the same seller", async () => {
    const { market, seller, openStall, viem } = await setup();
    await openStall();
    await viem.assertions.revertWithCustomError(
      market.write.openStall({ value: BOND, account: seller.account }),
      market,
      "StallExists",
    );
  });

  it("fails closed when the key-status precompile is not active", async () => {
    const { market, seller, networkHelpers, viem } = await setup();
    await networkHelpers.setCode(PQC_KEY_STATUS, "0x");
    await viem.assertions.revertWithCustomError(
      market.write.openStall({ value: BOND, account: seller.account }),
      market,
      "PrecompileInactive",
    );
  });

  it("lets the seller top up the bond", async () => {
    const { market, seller, openStall } = await setup();
    await openStall();
    await market.write.topUp({ value: parseEther("5"), account: seller.account });
    assert.equal((await market.read.stalls([seller.account.address]))[1], BOND + parseEther("5"));
  });

  it("refuses listing without a stall", async () => {
    const { market, outsider, viem } = await setup();
    await viem.assertions.revertWithCustomError(
      market.write.list([ITEM, PRICE, "x"], { account: outsider.account }),
      market,
      "NoStall",
    );
  });
});

describe("FramedMarket: buying", () => {
  it("sells to the buyer the seller signed for, and books the earnings", async () => {
    const { market, seller, buyerA, openStall, sale, viem } = await setup();
    await openStall();
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address);
    await viem.assertions.emitWithArgs(
      market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: buyerA.account }),
      market,
      "Sold",
      [seller.account.address, ITEM, buyerA.account.address, PRICE],
    );
    assert.equal((await market.read.listings([seller.account.address, ITEM]))[2].toLowerCase(), buyerA.account.address);
    assert.equal(await market.read.exposure([seller.account.address]), PRICE); // held until delivery
    assert.equal(await market.read.earnings([seller.account.address]), 0n);
  });

  it("refuses a sale signed with someone else's ML-DSA-87 key (the attacker's)", async () => {
    const { market, seller, attacker, openStall, sale, viem } = await setup();
    await openStall();
    const forged = await sale(otherKey, seller.account.address, attacker.account.address);
    await viem.assertions.revertWithCustomError(
      market.write.buy([seller.account.address, forged, sellerKey.publicKey], {
        value: PRICE,
        account: attacker.account,
      }),
      market,
      "BadSignature",
    );
  });

  it("refuses a public key that is not the one pinned for the stall", async () => {
    const { market, seller, attacker, openStall, sale, viem } = await setup();
    await openStall();
    const forged = await sale(otherKey, seller.account.address, attacker.account.address);
    await viem.assertions.revertWithCustomError(
      market.write.buy([seller.account.address, forged, otherKey.publicKey], { value: PRICE, account: attacker.account }),
      market,
      "WrongKey",
    );
  });

  it("refuses a real sale used by someone other than the named buyer", async () => {
    const { market, seller, buyerA, attacker, openStall, sale, viem } = await setup();
    await openStall();
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address);
    await viem.assertions.revertWithCustomError(
      market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: attacker.account }),
      market,
      "NotABuyer",
    );
  });

  it("refuses a real signature moved to another buyer's sale", async () => {
    const { market, seller, buyerA, attacker, openStall, sale, viem } = await setup();
    await openStall();
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address);
    const moved = { ...s, buyer: attacker.account.address };
    await viem.assertions.revertWithCustomError(
      market.write.buy([seller.account.address, moved, sellerKey.publicKey], {
        value: PRICE,
        account: attacker.account,
      }),
      market,
      "BadSignature",
    );
  });

  it("refuses a sale signed for another contract (domain separation)", async () => {
    const { market, seller, buyerA, openStall, sign, viem } = await setup();
    await openStall();
    const other = await viem.deployContract("FramedMarket", [parseEther("1"), EXIT_DELAY, SETTLE_DELAY]);
    const msg = await other.read.saleMessage([seller.account.address, ITEM, buyerA.account.address, PRICE]);
    const signature = await sign(sellerKey, msg);
    await viem.assertions.revertWithCustomError(
      market.write.buy(
        [seller.account.address, { itemId: ITEM, buyer: buyerA.account.address, price: PRICE, signature }, sellerKey.publicKey],
        { value: PRICE, account: buyerA.account },
      ),
      market,
      "BadSignature",
    );
  });

  it("refuses the wrong payment and a price that differs from the listing", async () => {
    const { market, seller, buyerA, openStall, sale, viem } = await setup();
    await openStall();
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address);
    await viem.assertions.revertWithCustomError(
      market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE - 1n, account: buyerA.account }),
      market,
      "WrongPrice",
    );
    const cheap = await sale(sellerKey, seller.account.address, buyerA.account.address, ITEM, parseEther("1"));
    await viem.assertions.revertWithCustomError(
      market.write.buy([seller.account.address, cheap, sellerKey.publicKey], {
        value: parseEther("1"),
        account: buyerA.account,
      }),
      market,
      "WrongPrice",
    );
  });

  it("refuses an item that is not listed", async () => {
    const { market, seller, buyerA, openStall, sale, viem } = await setup();
    await openStall();
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address, ITEM2);
    await viem.assertions.revertWithCustomError(
      market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: buyerA.account }),
      market,
      "ItemNotListed",
    );
  });

  it("refuses the same buyer buying twice", async () => {
    const { market, seller, buyerA, openStall, sale, viem } = await setup();
    await openStall();
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address);
    await market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: buyerA.account });
    await viem.assertions.revertWithCustomError(
      market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: buyerA.account }),
      market,
      "AlreadySold",
    );
  });

  it("refuses relisting a sold item", async () => {
    const { market, seller, buyerA, openStall, sale, viem } = await setup();
    await openStall();
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address);
    await market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: buyerA.account });
    await viem.assertions.revertWithCustomError(
      market.write.list([ITEM, PRICE, "again"], { account: seller.account }),
      market,
      "AlreadySold",
    );
  });

  it("fails closed when the verify precompile is not active", async () => {
    const { market, seller, buyerA, openStall, sale, networkHelpers, viem } = await setup();
    await openStall();
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address);
    await networkHelpers.setCode(PQC_VERIFY, "0x");
    await viem.assertions.revertWithCustomError(
      market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: buyerA.account }),
      market,
      "PrecompileInactive",
    );
  });
});

describe("FramedMarket: a real double sale is punished", () => {
  it("a second signed sale of a sold item refunds the buyer and splits the bond", async () => {
    const { market, seller, buyerA, buyerB, openStall, sale, publicClient, viem } = await setup();
    await openStall();
    const a = await sale(sellerKey, seller.account.address, buyerA.account.address);
    const b = await sale(sellerKey, seller.account.address, buyerB.account.address);
    await market.write.buy([seller.account.address, a, sellerKey.publicKey], { value: PRICE, account: buyerA.account });
    const burnBefore = await publicClient.getBalance({ address: BURN });
    await viem.assertions.emitWithArgs(
      market.write.buy([seller.account.address, b, sellerKey.publicKey], { value: PRICE, account: buyerB.account }),
      market,
      "DoubleSaleProven",
      [seller.account.address, ITEM, buyerA.account.address, buyerB.account.address, BOND, parseEther("2")],
    );
    assert.equal(await market.read.credit([buyerA.account.address]), parseEther("4"));
    assert.equal(await market.read.credit([buyerB.account.address]), parseEther("4") + PRICE);
    assert.equal((await publicClient.getBalance({ address: BURN })) - burnBefore, parseEther("2"));
    const s = await market.read.stalls([seller.account.address]);
    assert.equal(s[1], 0n);
    assert.equal(s[5], true);
  });

  it("a double sale settled off chain can be proven by either buyer", async () => {
    const { market, seller, buyerA, buyerB, openStall, sale, viem } = await setup();
    await openStall();
    const a = await sale(sellerKey, seller.account.address, buyerA.account.address);
    const b = await sale(sellerKey, seller.account.address, buyerB.account.address);
    await viem.assertions.emit(
      market.write.proveDoubleSale([seller.account.address, a, b, sellerKey.publicKey], { account: buyerB.account }),
      market,
      "DoubleSaleProven",
    );
    assert.equal(await market.read.credit([buyerA.account.address]), parseEther("4"));
    assert.equal(await market.read.credit([buyerB.account.address]), parseEther("4"));
  });

  it("only a named buyer can submit the proof (no copying it from the mempool)", async () => {
    const { market, seller, buyerA, buyerB, outsider, openStall, sale, viem } = await setup();
    await openStall();
    const a = await sale(sellerKey, seller.account.address, buyerA.account.address);
    const b = await sale(sellerKey, seller.account.address, buyerB.account.address);
    await viem.assertions.revertWithCustomError(
      market.write.proveDoubleSale([seller.account.address, a, b, sellerKey.publicKey], { account: outsider.account }),
      market,
      "NotABuyer",
    );
  });

  it("two sales to the same buyer are not a double sale", async () => {
    const { market, seller, buyerA, openStall, sale, viem } = await setup();
    await openStall();
    const a = await sale(sellerKey, seller.account.address, buyerA.account.address);
    const a2 = await sale(sellerKey, seller.account.address, buyerA.account.address, ITEM, parseEther("3"));
    await viem.assertions.revertWithCustomError(
      market.write.proveDoubleSale([seller.account.address, a, a2, sellerKey.publicKey], { account: buyerA.account }),
      market,
      "NotADoubleSale",
    );
  });

  it("sales of two different items are not a double sale", async () => {
    const { market, seller, buyerA, buyerB, openStall, sale, viem } = await setup();
    await openStall();
    const a = await sale(sellerKey, seller.account.address, buyerA.account.address);
    const b = await sale(sellerKey, seller.account.address, buyerB.account.address, ITEM2);
    await viem.assertions.revertWithCustomError(
      market.write.proveDoubleSale([seller.account.address, a, b, sellerKey.publicKey], { account: buyerA.account }),
      market,
      "NotADoubleSale",
    );
  });

  it("a closed stall cannot sell or be punished twice", async () => {
    const { market, seller, buyerA, buyerB, openStall, sale, viem } = await setup();
    await openStall();
    const a = await sale(sellerKey, seller.account.address, buyerA.account.address);
    const b = await sale(sellerKey, seller.account.address, buyerB.account.address);
    await market.write.proveDoubleSale([seller.account.address, a, b, sellerKey.publicKey], { account: buyerA.account });
    await viem.assertions.revertWithCustomError(
      market.write.proveDoubleSale([seller.account.address, a, b, sellerKey.publicKey], { account: buyerA.account }),
      market,
      "StallClosed",
    );
    await viem.assertions.revertWithCustomError(
      market.write.buy([seller.account.address, a, sellerKey.publicKey], { value: PRICE, account: buyerA.account }),
      market,
      "StallClosed",
    );
  });

  it("buyers withdraw their shares", async () => {
    const { market, seller, buyerA, buyerB, openStall, sale, publicClient } = await setup();
    await openStall();
    const a = await sale(sellerKey, seller.account.address, buyerA.account.address);
    const b = await sale(sellerKey, seller.account.address, buyerB.account.address);
    await market.write.proveDoubleSale([seller.account.address, a, b, sellerKey.publicKey], { account: buyerA.account });
    const before = await publicClient.getBalance({ address: market.address });
    await market.write.withdraw({ account: buyerA.account });
    assert.equal(before - (await publicClient.getBalance({ address: market.address })), parseEther("4"));
    assert.equal(await market.read.credit([buyerA.account.address]), 0n);
  });

  it("withdraw with nothing owed reverts", async () => {
    const { market, outsider, viem } = await setup();
    await viem.assertions.revertWithCustomError(market.write.withdraw({ account: outsider.account }), market, "NothingToPay");
  });
});

describe("FramedMarket: a quantum attacker cannot frame an honest seller", () => {
  it("a forged double sale (attacker's own ML-DSA key) is refused", async () => {
    const { market, seller, attacker, outsider, openStall, sale, viem } = await setup();
    await openStall();
    const a = await sale(otherKey, seller.account.address, attacker.account.address);
    const b = await sale(otherKey, seller.account.address, outsider.account.address);
    await viem.assertions.revertWithCustomError(
      market.write.proveDoubleSale([seller.account.address, a, b, sellerKey.publicKey], { account: attacker.account }),
      market,
      "BadSignature",
    );
    assert.equal((await market.read.stalls([seller.account.address]))[1], BOND);
  });

  it("one real sale plus one forged sale is refused", async () => {
    const { market, seller, buyerA, attacker, openStall, sale, viem } = await setup();
    await openStall();
    const real = await sale(sellerKey, seller.account.address, buyerA.account.address);
    const forged = await sale(otherKey, seller.account.address, attacker.account.address);
    await viem.assertions.revertWithCustomError(
      market.write.proveDoubleSale([seller.account.address, real, forged, sellerKey.publicKey], {
        account: attacker.account,
      }),
      market,
      "BadSignature",
    );
  });

  it("a key changed on chain after the bond cannot rewrite the evidence", async () => {
    const { market, seller, buyerA, buyerB, openStall, registerKey, sale, viem } = await setup();
    await openStall();
    await registerKey(seller.account.address, rotatedKey); // e.g. after an account takeover
    const a = await sale(rotatedKey, seller.account.address, buyerA.account.address);
    const b = await sale(rotatedKey, seller.account.address, buyerB.account.address);
    await viem.assertions.revertWithCustomError(
      market.write.proveDoubleSale([seller.account.address, a, b, rotatedKey.publicKey], { account: buyerA.account }),
      market,
      "WrongKey",
    );
  });
});

describe("FramedMarket: leaving and getting paid", () => {
  it("exit needs the seller's ML-DSA-87 signature and waits out the delay", async () => {
    const { market, seller, outsider, openStall, sign, networkHelpers, publicClient, viem } = await setup();
    await openStall();
    const to = outsider.account.address;
    const sig = await sign(sellerKey, await market.read.exitMessage([seller.account.address, to, 0n]));
    await market.write.requestExit([to, sellerKey.publicKey, sig], { account: seller.account });
    await viem.assertions.revertWithCustomError(market.write.finalizeExit([seller.account.address]), market, "ExitNotReady");
    await networkHelpers.time.increase(EXIT_DELAY);
    const before = await publicClient.getBalance({ address: to });
    await market.write.finalizeExit([seller.account.address], { account: seller.account });
    assert.equal((await publicClient.getBalance({ address: to })) - before, BOND);
  });

  it("an exit signed by another key is refused", async () => {
    const { market, seller, attacker, openStall, sign, viem } = await setup();
    await openStall();
    const msg = await market.read.exitMessage([seller.account.address, attacker.account.address, 0n]);
    const sig = await sign(otherKey, msg, sellerKey);
    await viem.assertions.revertWithCustomError(
      market.write.requestExit([attacker.account.address, sellerKey.publicKey, sig], { account: seller.account }),
      market,
      "BadSignature",
    );
  });

  it("an exit cannot be redirected to an address the seller did not sign", async () => {
    const { market, seller, outsider, attacker, openStall, sign, viem } = await setup();
    await openStall();
    const sig = await sign(sellerKey, await market.read.exitMessage([seller.account.address, outsider.account.address, 0n]));
    await viem.assertions.revertWithCustomError(
      market.write.requestExit([attacker.account.address, sellerKey.publicKey, sig], { account: seller.account }),
      market,
      "BadSignature",
    );
  });

  it("a double sale proven during the exit delay still takes the bond", async () => {
    const { market, seller, buyerA, buyerB, outsider, openStall, sale, sign, networkHelpers, viem } = await setup();
    await openStall();
    const a = await sale(sellerKey, seller.account.address, buyerA.account.address);
    const b = await sale(sellerKey, seller.account.address, buyerB.account.address);
    const sig = await sign(sellerKey, await market.read.exitMessage([seller.account.address, outsider.account.address, 0n]));
    await market.write.requestExit([outsider.account.address, sellerKey.publicKey, sig], { account: seller.account });
    await market.write.proveDoubleSale([seller.account.address, a, b, sellerKey.publicKey], { account: buyerB.account });
    await networkHelpers.time.increase(EXIT_DELAY);
    await viem.assertions.revertWithCustomError(market.write.finalizeExit([seller.account.address]), market, "NoStall");
  });

  it("no new sales, listings or top-ups while leaving", async () => {
    const { market, seller, buyerA, outsider, openStall, sale, sign, viem } = await setup();
    await openStall();
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address);
    const sig = await sign(sellerKey, await market.read.exitMessage([seller.account.address, outsider.account.address, 0n]));
    await market.write.requestExit([outsider.account.address, sellerKey.publicKey, sig], { account: seller.account });
    await viem.assertions.revertWithCustomError(
      market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: buyerA.account }),
      market,
      "ExitPending",
    );
    await viem.assertions.revertWithCustomError(
      market.write.list([ITEM2, PRICE, "x"], { account: seller.account }),
      market,
      "ExitPending",
    );
    await viem.assertions.revertWithCustomError(
      market.write.topUp({ value: 1n, account: seller.account }),
      market,
      "ExitPending",
    );
    await viem.assertions.revertWithCustomError(
      market.write.requestExit([outsider.account.address, sellerKey.publicKey, sig], { account: seller.account }),
      market,
      "ExitPending",
    );
  });

  it("finalizing an exit that was never requested reverts", async () => {
    const { market, seller, openStall, viem } = await setup();
    await openStall();
    await viem.assertions.revertWithCustomError(market.write.finalizeExit([seller.account.address]), market, "NoStall");
  });

  it("earnings go only where the seller's ML-DSA-87 signature says, once", async () => {
    const { market, seller, buyerA, outsider, openStall, sale, sign, publicClient, viem } = await setup();
    await openStall();
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address);
    await market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: buyerA.account });
    await market.write.confirmReceived([seller.account.address, s.itemId], { account: buyerA.account });
    const to = outsider.account.address;
    const sig = await sign(sellerKey, await market.read.payoutMessage([seller.account.address, to, PRICE, 0n]));
    const before = await publicClient.getBalance({ address: to });
    await market.write.payEarnings([seller.account.address, to, PRICE, sellerKey.publicKey, sig]);
    assert.equal((await publicClient.getBalance({ address: to })) - before, PRICE);
    await viem.assertions.revertWithCustomError(
      market.write.payEarnings([seller.account.address, to, PRICE, sellerKey.publicKey, sig]),
      market,
      "NothingToPay",
    );
  });

  it("a payout signature cannot be replayed after the nonce moves", async () => {
    const { market, seller, buyerA, outsider, openStall, sale, sign, viem } = await setup();
    await openStall();
    await market.write.list([ITEM2, PRICE, "phone"], { account: seller.account });
    const s1 = await sale(sellerKey, seller.account.address, buyerA.account.address);
    const s2 = await sale(sellerKey, seller.account.address, buyerA.account.address, ITEM2);
    await market.write.buy([seller.account.address, s1, sellerKey.publicKey], { value: PRICE, account: buyerA.account });
    await market.write.confirmReceived([seller.account.address, s1.itemId], { account: buyerA.account });
    await market.write.buy([seller.account.address, s2, sellerKey.publicKey], { value: PRICE, account: buyerA.account });
    await market.write.confirmReceived([seller.account.address, s2.itemId], { account: buyerA.account });
    const to = outsider.account.address;
    const sig = await sign(sellerKey, await market.read.payoutMessage([seller.account.address, to, PRICE, 0n]));
    await market.write.payEarnings([seller.account.address, to, PRICE, sellerKey.publicKey, sig]);
    await viem.assertions.revertWithCustomError(
      market.write.payEarnings([seller.account.address, to, PRICE, sellerKey.publicKey, sig]),
      market,
      "BadSignature",
    );
  });

  it("earnings cannot be paid with a forged signature", async () => {
    const { market, seller, buyerA, attacker, openStall, sale, sign, viem } = await setup();
    await openStall();
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address);
    await market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: buyerA.account });
    await market.write.confirmReceived([seller.account.address, s.itemId], { account: buyerA.account });
    const msg = await market.read.payoutMessage([seller.account.address, attacker.account.address, PRICE, 0n]);
    const sig = await sign(otherKey, msg, sellerKey);
    await viem.assertions.revertWithCustomError(
      market.write.payEarnings([seller.account.address, attacker.account.address, PRICE, sellerKey.publicKey, sig]),
      market,
      "BadSignature",
    );
  });

  it("a payout to an address that refuses money reverts and keeps the earnings", async () => {
    const { market, seller, buyerA, openStall, sale, sign, viem } = await setup();
    await openStall();
    const rejecter = await viem.deployContract("RejectEther");
    const s = await sale(sellerKey, seller.account.address, buyerA.account.address);
    await market.write.buy([seller.account.address, s, sellerKey.publicKey], { value: PRICE, account: buyerA.account });
    await market.write.confirmReceived([seller.account.address, s.itemId], { account: buyerA.account });
    const sig = await sign(sellerKey, await market.read.payoutMessage([seller.account.address, rejecter.address, PRICE, 0n]));
    await viem.assertions.revertWithCustomError(
      market.write.payEarnings([seller.account.address, rejecter.address, PRICE, sellerKey.publicKey, sig]),
      market,
      "TransferFailed",
    );
    assert.equal(await market.read.earnings([seller.account.address]), PRICE);
  });

  it("payEarnings for an unknown seller reverts", async () => {
    const { market, outsider, viem } = await setup();
    await viem.assertions.revertWithCustomError(
      market.write.payEarnings([outsider.account.address, zeroAddress, 1n, "0x", "0x"]),
      market,
      "NoStall",
    );
  });
});
