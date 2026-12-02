import { network } from "hardhat";
import { keccak256, parseEther, toHex, type Address, type Hex } from "viem";

import { PQC_KEY_STATUS, PQC_VERIFY, pqCheck, pqKey, pqSign, type PqKey } from "./helpers.js";

export const BOND = parseEther("10");
export const PRICE = parseEther("2");
export const EXIT_DELAY = 3600n;
export const SETTLE_DELAY = 7200n;
export const ITEM = keccak256(toHex("ticket:afrobeats-lagos-2026:row-F-seat-12"));
export const ITEM2 = keccak256(toHex("phone:imei-356938035643809"));
export const BURN = "0x000000000000000000000000000000000000dEaD";

export const sellerKey = pqKey(1);
export const otherKey = pqKey(2); // the attacker's own ML-DSA key: valid, but not the seller's
export const rotatedKey = pqKey(3);

export async function setup() {
  const { viem, networkHelpers } = await network.connect();
  const [seller, buyerA, buyerB, attacker, outsider] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();

  // Put the precompile stand-ins at the real precompile addresses.
  const v = await viem.deployContract("MockPqcVerify");
  const k = await viem.deployContract("MockPqcKeyStatus");
  await networkHelpers.setCode(PQC_VERIFY, (await publicClient.getCode({ address: v.address }))!);
  await networkHelpers.setCode(PQC_KEY_STATUS, (await publicClient.getCode({ address: k.address }))!);
  const verifier = await viem.getContractAt("MockPqcVerify", PQC_VERIFY);
  const keyStatus = await viem.getContractAt("MockPqcKeyStatus", PQC_KEY_STATUS);

  const market = await viem.deployContract("FramedMarket", [parseEther("1"), EXIT_DELAY, SETTLE_DELAY]);

  const registerKey = (who: Address, key: PqKey, proven = true, alg = 1) =>
    keyStatus.write.setKey([who, true, alg, key.publicKey, proven]);

  /** Sign with a real ML-DSA-87 key; the stand-in accepts it only if noble verifies it. */
  const sign = async (key: PqKey, message: Hex, against: PqKey = key) => {
    const signature = pqSign(key, message);
    if (pqCheck(against.publicKey, signature, message)) {
      await verifier.write.setValid([against.publicKey, signature, message]);
    }
    return signature;
  };

  const sale = async (key: PqKey, sellerAddr: Address, buyer: Address, itemId: Hex = ITEM, price = PRICE) => {
    const msg = await market.read.saleMessage([sellerAddr, itemId, buyer, price]);
    return { itemId, buyer, price, signature: await sign(key, msg, sellerKey) };
  };

  const openStall = async () => {
    await registerKey(seller.account.address, sellerKey);
    await market.write.openStall({ value: BOND, account: seller.account });
    await market.write.list([ITEM, PRICE, "ipfs://ticket"], { account: seller.account });
  };

  return {
    viem,
    networkHelpers,
    publicClient,
    market,
    verifier,
    keyStatus,
    seller,
    buyerA,
    buyerB,
    attacker,
    outsider,
    registerKey,
    sign,
    sale,
    openStall,
  };
}

