import { network } from "hardhat";
import { parseEther, toHex, type Address, type Hex } from "viem";

import { PQC_KEY_STATUS, PQC_VERIFY, pqCheck, pqKey, pqSign, type PqKey } from "./helpers.js";

export const DEPOSIT = parseEther("10");
export const FACE = parseEther("5"); // invoice amount
export const ADVANCE = parseEther("4"); // 80% advance
export const EXIT_DELAY = 3600n;
export const HOLD = 7200n;
export const BURN = "0x000000000000000000000000000000000000dEaD";

export const supplierKey = pqKey(1);
export const attackerKey = pqKey(2); // the attacker's own ML-DSA key: valid, but not the supplier's
export const rotatedKey = pqKey(3);
export const customerKey = pqKey(4);

export async function setup() {
  const { viem, networkHelpers } = await network.connect();
  const [supplier, customer, lenderA, lenderB, attacker, outsider] = await viem.getWalletClients();
  const publicClient = await viem.getPublicClient();

  const v = await viem.deployContract("MockPqcVerify");
  const k = await viem.deployContract("MockPqcKeyStatus");
  await networkHelpers.setCode(PQC_VERIFY, (await publicClient.getCode({ address: v.address }))!);
  await networkHelpers.setCode(PQC_KEY_STATUS, (await publicClient.getCode({ address: k.address }))!);
  const verifier = await viem.getContractAt("MockPqcVerify", PQC_VERIFY);
  const keyStatus = await viem.getContractAt("MockPqcKeyStatus", PQC_KEY_STATUS);

  const lien = await viem.deployContract("LienRegistry", [parseEther("1"), EXIT_DELAY, HOLD, "qorechain-diana"]);
  const now = BigInt((await publicClient.getBlock()).timestamp);

  const invoice = (number = "INV-4471", amount = FACE, debtor: Address = customer.account.address) => ({
    debtor,
    number,
    amount,
    dueDate: now + 30n * 86400n,
  });
  type Inv = ReturnType<typeof invoice>;

  const registerKey = (who: Address, key: PqKey, proven = true, alg = 1) =>
    keyStatus.write.setKey([who, true, alg, key.publicKey, proven]);

  /** Sign text the way QoreX does (prefix + text) with a real ML-DSA-87 key. The local
   *  stand-in accepts it only if noble verifies it against `against`. */
  const signText = async (key: PqKey, text: string, against: PqKey = key) => {
    const bytes = (await lien.read.signedBytes([text])) as Hex;
    const signature = pqSign(key, bytes);
    if (pqCheck(against.publicKey, signature, bytes)) await verifier.write.setValid([against.publicKey, signature, bytes]);
    return signature;
  };

  const pledge = async (key: PqKey, inv: Inv, lender: Address, advance = ADVANCE, supplierAddr: Address = supplier.account.address) => ({
    lender,
    advance,
    signature: await signText(key, await lien.read.pledgeText([supplierAddr, inv, lender, advance]), supplierKey),
  });

  const confirm = async (inv: Inv, key: PqKey = customerKey, supplierAddr: Address = supplier.account.address) =>
    signText(key, await lien.read.confirmText([supplierAddr, inv]), customerKey);

  const open = async () => {
    await registerKey(supplier.account.address, supplierKey);
    await registerKey(customer.account.address, customerKey);
    await lien.write.postDeposit({ value: DEPOSIT, account: supplier.account });
  };

  /** Lender funds `inv` with a real pledge and a real customer confirmation. */
  const fundAs = async (lender: typeof lenderA, inv: Inv, advance = ADVANCE) =>
    lien.write.fund(
      [supplier.account.address, inv, await pledge(supplierKey, inv, lender.account.address, advance), await confirm(inv), supplierKey.publicKey],
      { value: advance, account: lender.account },
    );

  return {
    viem, networkHelpers, publicClient, lien, verifier, keyStatus,
    supplier, customer, lenderA, lenderB, attacker, outsider,
    invoice, registerKey, signText, pledge, confirm, open, fundAs, toHex,
  };
}
