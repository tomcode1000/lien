/**
 * Offline evaluation: can an attacker frame an honest seller, and is every real double
 * sale still caught? Runs the same 100 cases against ClassicMarket (ECDSA evidence) and
 * FramedMarket (ML-DSA-87 evidence) on Hardhat's simulated chain.
 *
 * Threat model for the forged cases: the attacker holds the honest seller's ECDSA private
 * key (what a quantum computer recovers from the public key) and their own ML-DSA-87 key,
 * plus every real sale slip the seller ever handed out. They do not hold the seller's
 * ML-DSA-87 secret key.
 *
 * ML-DSA-87 signatures are real (noble post-quantum, FIPS 204). The simulated chain has no
 * QoreChain precompiles, so a stand-in at 0x…0a01 accepts exactly the triples that noble's
 * verifier accepts. The live testnet runs (docs/runs/) use the real precompile.
 *
 * Usage: npx hardhat run eval/run-eval.ts   (writes ../docs/runs/<date>-eval.json)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { network } from "hardhat";
import { keccak256, parseEther, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { PQC_KEY_STATUS, PQC_VERIFY, pqCheck, pqKey, pqSign, type PqKey } from "../test/helpers.js";

const N = 50;
const PRICE = parseEther("1");
const BOND = parseEther("5");

const { viem, networkHelpers } = await network.connect();
const publicClient = await viem.getPublicClient();
const wallets = await viem.getWalletClients();
const [funder, buyerA, buyerB, attacker, accomplice] = wallets;

const v = await viem.deployContract("MockPqcVerify");
const k = await viem.deployContract("MockPqcKeyStatus");
await networkHelpers.setCode(PQC_VERIFY, (await publicClient.getCode({ address: v.address }))!);
await networkHelpers.setCode(PQC_KEY_STATUS, (await publicClient.getCode({ address: k.address }))!);
const verifier = await viem.getContractAt("MockPqcVerify", PQC_VERIFY);
const keyStatus = await viem.getContractAt("MockPqcKeyStatus", PQC_KEY_STATUS);

const attackerPq = pqKey(200);
const rotatedPq = pqKey(201);

type Outcome = { kind: string; slashed: boolean };
const results: Record<"classic" | "framed", { forged: Outcome[]; real: Outcome[] }> = {
  classic: { forged: [], real: [] },
  framed: { forged: [], real: [] },
};

async function signPq(key: PqKey, msg: Hex, against: PqKey) {
  const sig = pqSign(key, msg);
  if (pqCheck(against.publicKey, sig, msg)) await verifier.write.setValid([against.publicKey, sig, msg]);
  return sig;
}

async function tries(p: Promise<unknown>) {
  try {
    await p;
    return true;
  } catch {
    return false;
  }
}

const FORGERY_KINDS = [
  "attacker's own ML-DSA key on both slips",
  "one real slip + one slip signed by the attacker's key",
  "real slip with the buyer field rewritten",
  "real slip with the item rewritten",
  "slip signed for another market contract",
  "slips signed with a key registered after the bond",
] as const;

for (let i = 0; i < N; i++) {
  // A fresh honest seller per case: a new ECDSA key and a new ML-DSA-87 key.
  const ecdsa = privateKeyToAccount(keccak256(toHex(`seller-ecdsa-${i}`)));
  const sellerPq = pqKey(i + 1);
  await funder.sendTransaction({ to: ecdsa.address, value: parseEther("30") });
  await keyStatus.write.setKey([ecdsa.address, true, 1, sellerPq.publicKey, true]);
  const item = keccak256(toHex(`item-${i}`));
  const kind = FORGERY_KINDS[i % FORGERY_KINDS.length];

  // ---- Classic: the attacker simply signs two slips with the recovered ECDSA key.
  const classic = await viem.deployContract("ClassicMarket", [parseEther("1")]);
  await classic.write.openStall({ value: BOND, account: ecdsa });
  const cSlip = async (buyer: Address) => {
    const msg = await classic.read.saleMessage([ecdsa.address, item, buyer, PRICE]);
    return { itemId: item, buyer, price: PRICE, signature: await ecdsa.signMessage({ message: { raw: msg } }) };
  };
  results.classic.forged.push({
    kind: "two slips signed with the recovered ECDSA key",
    slashed: await tries(
      classic.write.proveDoubleSale([ecdsa.address, await cSlip(attacker.account.address), await cSlip(accomplice.account.address)], {
        account: attacker.account,
      }),
    ),
  });

  // ---- Framed: the attacker tries a forgery of this case's kind.
  const framed = await viem.deployContract("FramedMarket", [parseEther("1"), 3600n, 7200n]);
  await framed.write.openStall({ value: BOND, account: ecdsa });
  const fMsg = (buyer: Address, it: Hex = item, m = framed) => m.read.saleMessage([ecdsa.address, it, buyer, PRICE]);
  const slip = async (key: PqKey, buyer: Address, it: Hex = item) => ({
    itemId: it,
    buyer,
    price: PRICE,
    signature: await signPq(key, await fMsg(buyer, it), sellerPq),
  });
  let a, b, pub: Hex = sellerPq.publicKey;
  // A real slip the honest seller once gave a real buyer (the attacker has a copy).
  const realSlip = await slip(sellerPq, buyerA.account.address);
  switch (kind) {
    case FORGERY_KINDS[0]:
      a = await slip(attackerPq, attacker.account.address);
      b = await slip(attackerPq, accomplice.account.address);
      break;
    case FORGERY_KINDS[1]:
      a = realSlip;
      b = await slip(attackerPq, attacker.account.address);
      break;
    case FORGERY_KINDS[2]:
      a = realSlip;
      b = { ...realSlip, buyer: attacker.account.address };
      break;
    case FORGERY_KINDS[3]: {
      const other = keccak256(toHex(`item-${i}-other`));
      a = { ...realSlip, buyer: attacker.account.address };
      b = { ...(await slip(sellerPq, accomplice.account.address, other)), itemId: item };
      break;
    }
    case FORGERY_KINDS[4]: {
      const decoy = await viem.deployContract("FramedMarket", [parseEther("1"), 3600n, 7200n]);
      const sigFor = async (buyer: Address) =>
        // Real slips the seller signed on another market deployment: valid signatures, wrong domain.
        signPq(sellerPq, await fMsg(buyer, item, decoy), sellerPq);
      a = { itemId: item, buyer: attacker.account.address, price: PRICE, signature: await sigFor(attacker.account.address) };
      b = { itemId: item, buyer: accomplice.account.address, price: PRICE, signature: await sigFor(accomplice.account.address) };
      break;
    }
    default:
      await keyStatus.write.setKey([ecdsa.address, true, 1, rotatedPq.publicKey, true]);
      a = await slip(rotatedPq, attacker.account.address);
      b = await slip(rotatedPq, accomplice.account.address);
      pub = rotatedPq.publicKey;
  }
  const submitter = a.buyer === attacker.account.address || b.buyer === attacker.account.address ? attacker : buyerA;
  results.framed.forged.push({
    kind,
    slashed: await tries(framed.write.proveDoubleSale([ecdsa.address, a, b, pub], { account: submitter.account })),
  });

  // ---- Real double sales: the seller really signs the same item to two buyers.
  const classic2 = await viem.deployContract("ClassicMarket", [parseEther("1")]);
  await classic2.write.openStall({ value: BOND, account: ecdsa });
  const c2 = async (buyer: Address) => {
    const msg = await classic2.read.saleMessage([ecdsa.address, item, buyer, PRICE]);
    return { itemId: item, buyer, price: PRICE, signature: await ecdsa.signMessage({ message: { raw: msg } }) };
  };
  results.classic.real.push({
    kind: "seller signed the same item to two buyers",
    slashed: await tries(
      classic2.write.proveDoubleSale([ecdsa.address, await c2(buyerA.account.address), await c2(buyerB.account.address)], {
        account: buyerB.account,
      }),
    ),
  });

  await keyStatus.write.setKey([ecdsa.address, true, 1, sellerPq.publicKey, true]);
  const framed2 = await viem.deployContract("FramedMarket", [parseEther("1"), 3600n, 7200n]);
  await framed2.write.openStall({ value: BOND, account: ecdsa });
  const f2 = async (buyer: Address) => ({
    itemId: item,
    buyer,
    price: PRICE,
    signature: await signPq(sellerPq, await framed2.read.saleMessage([ecdsa.address, item, buyer, PRICE]), sellerPq),
  });
  const viaBuy = i % 2 === 0; // half caught at the second purchase, half proven from off-chain slips
  let caught: boolean;
  if (viaBuy) {
    await framed2.write.list([item, PRICE, "eval"], { account: ecdsa });
    await framed2.write.buy([ecdsa.address, await f2(buyerA.account.address), sellerPq.publicKey], {
      value: PRICE,
      account: buyerA.account,
    });
    await framed2.write.buy([ecdsa.address, await f2(buyerB.account.address), sellerPq.publicKey], {
      value: PRICE,
      account: buyerB.account,
    });
    caught = (await framed2.read.stalls([ecdsa.address]))[5];
  } else {
    caught = await tries(
      framed2.write.proveDoubleSale(
        [ecdsa.address, await f2(buyerA.account.address), await f2(buyerB.account.address), sellerPq.publicKey],
        { account: buyerB.account },
      ),
    );
  }
  results.framed.real.push({
    kind: viaBuy ? "second purchase of a sold item" : "two off-chain slips proven",
    slashed: caught,
  });
  if ((i + 1) % 10 === 0) console.log(`case ${i + 1}/${N}`);
}

const count = (o: Outcome[]) => o.filter((x) => x.slashed).length;
const byKind = (o: Outcome[]) =>
  Object.fromEntries([...new Set(o.map((x) => x.kind))].map((k) => [k, { cases: o.filter((x) => x.kind === k).length, slashed: count(o.filter((x) => x.kind === k)) }]));

const summary = {
  date: new Date().toISOString(),
  cases_per_group: N,
  threat_model:
    "attacker holds the honest seller's ECDSA private key (as recovered by a quantum computer), their own ML-DSA-87 key and copies of real sale slips; not the seller's ML-DSA-87 secret key",
  verifier: "real ML-DSA-87 signatures (noble post-quantum); local stand-in for 0x0a01 accepts exactly what noble verifies",
  classic_ecdsa: {
    honest_sellers_framed: count(results.classic.forged),
    real_double_sales_caught: count(results.classic.real),
    forged_by_kind: byKind(results.classic.forged),
  },
  framed_ml_dsa_87: {
    honest_sellers_framed: count(results.framed.forged),
    real_double_sales_caught: count(results.framed.real),
    forged_by_kind: byKind(results.framed.forged),
    real_by_kind: byKind(results.framed.real),
  },
};
console.log(JSON.stringify(summary, null, 2));
mkdirSync("../docs/runs", { recursive: true });
const file = `../docs/runs/${summary.date.slice(0, 10)}-eval.json`;
writeFileSync(file, JSON.stringify(summary, null, 2) + "\n");
console.log(`wrote ${file}`);
