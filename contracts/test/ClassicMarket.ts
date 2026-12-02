import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { keccak256, parseEther, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const BOND = parseEther("10");
const ITEM = keccak256(toHex("ticket:afrobeats-lagos-2026:row-F-seat-12"));

// The honest seller's ECDSA key. In the story, a quantum computer recovered it from the
// public key the seller exposed by sending one transaction. Throwaway test key.
const SELLER_PK = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as const;

async function setup() {
  const { viem } = await network.connect();
  const [funder, attacker, accomplice, buyerA] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();
  const seller = privateKeyToAccount(SELLER_PK);
  await funder.sendTransaction({ to: seller.address, value: parseEther("20") });
  const market = await viem.deployContract("ClassicMarket", [parseEther("1")]);
  await market.write.openStall({ value: BOND, account: seller });
  const forge = async (buyer: `0x${string}`, signer = seller) => {
    const msg = await market.read.saleMessage([seller.address, ITEM, buyer, parseEther("2")]);
    const signature = await signer.signMessage({ message: { raw: msg as Hex } });
    return { itemId: ITEM, buyer, price: parseEther("2"), signature };
  };
  return { viem, publicClient, market, seller, attacker, accomplice, buyerA, forge };
}

describe("ClassicMarket (control group): ECDSA evidence can be forged", () => {
  it("with the seller's recovered ECDSA key, an attacker frames an honest seller and takes the bond", async () => {
    const { market, seller, attacker, accomplice, forge, viem } = await setup();
    // The seller never sold anything. The attacker signs two "sales" with the stolen key.
    const a = await forge(attacker.account.address);
    const b = await forge(accomplice.account.address);
    await viem.assertions.emit(
      market.write.proveDoubleSale([seller.address, a, b], { account: attacker.account }),
      market,
      "DoubleSaleProven",
    );
    assert.equal(await market.read.bond([seller.address]), 0n);
    assert.equal(await market.read.credit([attacker.account.address]), parseEther("4"));
    assert.equal(await market.read.credit([accomplice.account.address]), parseEther("4"));
  });

  it("refuses signatures from a key that is not the seller's", async () => {
    const { market, seller, attacker, accomplice, forge, viem } = await setup();
    const stranger = privateKeyToAccount("0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba");
    const a = await forge(attacker.account.address, stranger);
    const b = await forge(accomplice.account.address, stranger);
    await viem.assertions.revertWithCustomError(
      market.write.proveDoubleSale([seller.address, a, b], { account: attacker.account }),
      market,
      "BadSignature",
    );
  });

  it("refuses a malformed signature", async () => {
    const { market, seller, attacker, accomplice, forge, viem } = await setup();
    const a = await forge(attacker.account.address);
    const b = { ...(await forge(accomplice.account.address)), signature: "0x1234" as Hex };
    await viem.assertions.revertWithCustomError(
      market.write.proveDoubleSale([seller.address, a, b], { account: attacker.account }),
      market,
      "BadSignature",
    );
  });

  it("refuses a proof submitted by someone who is not a named buyer", async () => {
    const { market, seller, attacker, accomplice, buyerA, forge, viem } = await setup();
    const a = await forge(attacker.account.address);
    const b = await forge(accomplice.account.address);
    await viem.assertions.revertWithCustomError(
      market.write.proveDoubleSale([seller.address, a, b], { account: buyerA.account }),
      market,
      "NotABuyer",
    );
  });

  it("refuses two sales to the same buyer", async () => {
    const { market, seller, attacker, forge, viem } = await setup();
    const a = await forge(attacker.account.address);
    await viem.assertions.revertWithCustomError(
      market.write.proveDoubleSale([seller.address, a, a], { account: attacker.account }),
      market,
      "NotADoubleSale",
    );
  });
});
