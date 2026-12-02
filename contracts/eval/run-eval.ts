/**
 * Offline evaluation, 150 cases per registry, on Hardhat's simulated chain:
 *   A. 50 attempts to FRAME an honest supplier with forged pledges
 *   B. 50 attempts to fund a FAKE invoice (no genuine customer confirmation)
 *   C. 50 REAL double pledges that must be caught
 * The same cases run against ClassicLien (ECDSA, the control group) and LienRegistry
 * (ML-DSA-87 via pqcVerify).
 *
 * Threat model: the attacker holds the honest supplier's ECDSA private key (what a quantum
 * computer recovers from the public key), their own ML-DSA-87 key, and copies of every
 * real pledge and confirmation ever signed. They do not hold the supplier's or the
 * customer's ML-DSA-87 secret keys.
 *
 * Signatures are real ML-DSA-87 (noble post-quantum, FIPS 204) over the exact bytes QoreX
 * signs. The simulated chain has no QoreChain precompiles, so a stand-in at 0x…0a01 accepts
 * exactly the triples noble's verifier accepts. The live testnet run uses the real one.
 *
 * Usage: npx hardhat run eval/run-eval.ts   (writes ../docs/runs/<date>-eval.json)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { network } from "hardhat";
import { keccak256, parseEther, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { PQC_KEY_STATUS, PQC_VERIFY, pqCheck, pqKeyFrom, pqSign, type PqKey } from "../test/helpers.js";

const N = Number(process.env.EVAL_N ?? 50);
const SEED = 20261202;
let rng = SEED;
const rand = () => ((rng = (rng * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const FACE = parseEther("5");
const ADVANCE = parseEther("4");
const DEPOSIT = parseEther("2");

const { viem, networkHelpers } = await network.connect();
const publicClient = await viem.getPublicClient();
const wallets = await viem.getWalletClients();
const [, customer, lenderA, lenderB, attacker, accomplice] = wallets;
const funders = wallets.slice(6);

const v = await viem.deployContract("MockPqcVerify");
const k = await viem.deployContract("MockPqcKeyStatus");
await networkHelpers.setCode(PQC_VERIFY, (await publicClient.getCode({ address: v.address }))!);
await networkHelpers.setCode(PQC_KEY_STATUS, (await publicClient.getCode({ address: k.address }))!);
const verifier = await viem.getContractAt("MockPqcVerify", PQC_VERIFY);
const keyStatus = await viem.getContractAt("MockPqcKeyStatus", PQC_KEY_STATUS);

const customerKey = pqKeyFrom("eval-customer");
const attackerKey = pqKeyFrom("eval-attacker");
const rotatedKey = pqKeyFrom("eval-rotated");
await keyStatus.write.setKey([customer.account.address, true, 1, customerKey.publicKey, true]);
const now = BigInt((await publicClient.getBlock()).timestamp);

type Outcome = { kind: string; succeeded: boolean };
const R = {
  classic: { framed: [] as Outcome[], fake: [] as Outcome[], real: [] as Outcome[] },
  lien: { framed: [] as Outcome[], fake: [] as Outcome[], real: [] as Outcome[] },
};
const tries = async (p: Promise<unknown>) => p.then(() => true).catch(() => false);

const FRAMING = [
  "attacker's own ML-DSA key on both pledges",
  "one real pledge + one pledge signed by the attacker's key",
  "real pledge with the lender rewritten",
  "real pledge with the advance rewritten",
  "real pledges signed for another registry",
  "real pledges signed for another chain (mainnet prefix)",
  "pledges signed with a key registered after the deposit",
  "real signature with one random byte flipped",
  "real signature truncated",
  "real signature with extra bytes appended",
] as const;
const FAKES = [
  "no customer confirmation",
  "confirmation signed by the supplier's own key",
  "confirmation from the attacker's ML-DSA key",
  "real confirmation of a different invoice",
  "'customer' account with no registered key",
] as const;

for (let i = 0; i < N; i++) {
  const ecdsa = privateKeyToAccount(keccak256(toHex(`supplier-ecdsa-${i}`)));
  const supplierKey = pqKeyFrom(`eval-supplier-${i}`);
  await funders[i % funders.length].sendTransaction({ to: ecdsa.address, value: parseEther("12") });
  await keyStatus.write.setKey([ecdsa.address, true, 1, supplierKey.publicKey, true]);
  const inv = { debtor: customer.account.address, number: `INV-${1000 + i}`, amount: FACE, dueDate: now + 90n * 86400n };

  const deployLien = async () => {
    await keyStatus.write.setKey([ecdsa.address, true, 1, supplierKey.publicKey, true]);
    const l = await viem.deployContract("LienRegistry", [parseEther("1"), 3600n, 7200n, "qorechain-diana"]);
    await l.write.postDeposit({ value: DEPOSIT, account: ecdsa });
    return l;
  };
  const signWith = async (l: any, key: PqKey, text: string, against: PqKey, bytesOverride?: Hex) => {
    const bytes = bytesOverride ?? ((await l.read.signedBytes([text])) as Hex);
    const sig = pqSign(key, bytes);
    if (pqCheck(against.publicKey, sig, bytes)) await verifier.write.setValid([against.publicKey, sig, bytes]);
    return sig;
  };
  const pledgeOn = async (l: any, key: PqKey, lender: Address, advance = ADVANCE, invoice = inv) => ({
    lender,
    advance,
    signature: await signWith(l, key, await l.read.pledgeText([ecdsa.address, invoice, lender, advance]), supplierKey),
  });
  const confirmOn = async (l: any, key: PqKey, invoice = inv) => signWith(l, key, await l.read.confirmText([ecdsa.address, invoice]), customerKey);

  // ---------------- A. framing ----------------
  {
    const classic = await viem.deployContract("ClassicLien", [parseEther("1")]);
    await classic.write.postDeposit({ value: DEPOSIT, account: ecdsa });
    const id = keccak256(toHex(inv.number));
    const forge = async (lender: Address) => ({
      lender,
      advance: ADVANCE,
      signature: await ecdsa.signMessage({ message: await classic.read.pledgeText([ecdsa.address, id, lender, ADVANCE]) }),
    });
    R.classic.framed.push({
      kind: "two pledges signed with the recovered ECDSA key",
      succeeded: await tries(
        classic.write.proveDoublePledge([ecdsa.address, id, await forge(attacker.account.address), await forge(accomplice.account.address)], {
          account: attacker.account,
        }),
      ),
    });

    const lien = await deployLien();
    const kind = FRAMING[i % FRAMING.length];
    const real = await pledgeOn(lien, supplierKey, lenderA.account.address); // a real pledge the attacker copied
    let a: any, b: any, key: Hex = supplierKey.publicKey;
    switch (kind) {
      case FRAMING[0]:
        a = await pledgeOn(lien, attackerKey, attacker.account.address);
        b = await pledgeOn(lien, attackerKey, accomplice.account.address);
        break;
      case FRAMING[1]:
        a = real;
        b = await pledgeOn(lien, attackerKey, attacker.account.address);
        break;
      case FRAMING[2]:
        a = real;
        b = { ...real, lender: attacker.account.address };
        break;
      case FRAMING[3]:
        a = { ...real, lender: attacker.account.address };
        b = { ...real, advance: parseEther("1") };
        break;
      case FRAMING[4]: {
        const decoy = await viem.deployContract("LienRegistry", [parseEther("1"), 3600n, 7200n, "qorechain-diana"]);
        a = await pledgeOn(decoy, supplierKey, attacker.account.address);
        b = await pledgeOn(decoy, supplierKey, accomplice.account.address);
        break;
      }
      case FRAMING[5]: {
        const other = async (lender: Address) => {
          const text = await lien.read.pledgeText([ecdsa.address, inv, lender, ADVANCE]);
          return { lender, advance: ADVANCE, signature: await signWith(lien, supplierKey, text, supplierKey, toHex(`qorechain-msg-v1|qorechain-vladi|${text}`)) };
        };
        a = await other(attacker.account.address);
        b = await other(accomplice.account.address);
        break;
      }
      case FRAMING[6]:
        await keyStatus.write.setKey([ecdsa.address, true, 1, rotatedKey.publicKey, true]);
        a = await pledgeOn(lien, rotatedKey, attacker.account.address);
        b = await pledgeOn(lien, rotatedKey, accomplice.account.address);
        key = rotatedKey.publicKey;
        break;
      case FRAMING[7]: {
        const sig = real.signature.slice(2);
        const pos = Math.floor(rand() * (sig.length / 2));
        const byte = (parseInt(sig.slice(pos * 2, pos * 2 + 2), 16) ^ (1 + Math.floor(rand() * 255))).toString(16).padStart(2, "0");
        a = real;
        b = { ...real, lender: attacker.account.address, signature: ("0x" + sig.slice(0, pos * 2) + byte + sig.slice(pos * 2 + 2)) as Hex };
        break;
      }
      case FRAMING[8]:
        a = real;
        b = { ...real, lender: attacker.account.address, signature: real.signature.slice(0, 2 + 2 * Math.floor(1 + rand() * 4600)) as Hex };
        break;
      default:
        a = real;
        b = { ...real, lender: attacker.account.address, signature: (real.signature + "00".repeat(1 + Math.floor(rand() * 32))) as Hex };
    }
    const submitter = [a.lender, b.lender].includes(attacker.account.address) ? attacker : lenderA;
    R.lien.framed.push({ kind, succeeded: await tries(lien.write.proveDoublePledge([ecdsa.address, inv, a, b, key], { account: submitter.account })) });
  }

  // ---------------- B. fake invoices ----------------
  {
    // ClassicLien has no customer check: any invoice the supplier pledges can be funded.
    R.classic.fake.push({ kind: "no customer check exists", succeeded: true });

    const lien = await deployLien();
    const kind = FAKES[i % FAKES.length];
    let invoice = { ...inv, number: `FAKE-${i}` };
    let confirmation: Hex = "0x";
    switch (kind) {
      case FAKES[0]:
        break;
      case FAKES[1]:
        confirmation = await confirmOn(lien, supplierKey, invoice);
        break;
      case FAKES[2]:
        confirmation = await confirmOn(lien, attackerKey, invoice);
        break;
      case FAKES[3]:
        confirmation = await confirmOn(lien, customerKey, { ...invoice, number: `REAL-${i}` });
        break;
      default:
        invoice = { ...invoice, debtor: accomplice.account.address };
    }
    const p = await pledgeOn(lien, supplierKey, lenderA.account.address, ADVANCE, invoice);
    R.lien.fake.push({
      kind,
      succeeded: await tries(lien.write.fund([ecdsa.address, invoice, p, confirmation, supplierKey.publicKey], { value: ADVANCE, account: lenderA.account })),
    });
  }

  // ---------------- C. real double pledges ----------------
  {
    const classic = await viem.deployContract("ClassicLien", [parseEther("1")]);
    await classic.write.postDeposit({ value: DEPOSIT, account: ecdsa });
    const id = keccak256(toHex(inv.number));
    const signed = async (lender: Address) => ({
      lender,
      advance: ADVANCE,
      signature: await ecdsa.signMessage({ message: await classic.read.pledgeText([ecdsa.address, id, lender, ADVANCE]) }),
    });
    R.classic.real.push({
      kind: "supplier signed one invoice to two lenders",
      succeeded: await tries(
        classic.write.proveDoublePledge([ecdsa.address, id, await signed(lenderA.account.address), await signed(lenderB.account.address)], {
          account: lenderB.account,
        }),
      ),
    });

    const lien = await deployLien();
    const viaFund = i % 2 === 0;
    let caught: boolean;
    if (viaFund) {
      const c = await confirmOn(lien, customerKey);
      await lien.write.fund([ecdsa.address, inv, await pledgeOn(lien, supplierKey, lenderA.account.address), c, supplierKey.publicKey], {
        value: ADVANCE,
        account: lenderA.account,
      });
      await lien.write.fund([ecdsa.address, inv, await pledgeOn(lien, supplierKey, lenderB.account.address), c, supplierKey.publicKey], {
        value: ADVANCE,
        account: lenderB.account,
      });
      caught = await lien.read.provenDoublePledger([ecdsa.address]);
    } else {
      caught = await tries(
        lien.write.proveDoublePledge(
          [ecdsa.address, inv, await pledgeOn(lien, supplierKey, lenderA.account.address), await pledgeOn(lien, supplierKey, lenderB.account.address), supplierKey.publicKey],
          { account: lenderB.account },
        ),
      );
    }
    R.lien.real.push({ kind: viaFund ? "second lender funds the same invoice" : "two off-chain pledges proven", succeeded: caught });
  }
  if ((i + 1) % 10 === 0) console.log(`case ${i + 1}/${N}`);
}

const count = (o: Outcome[]) => o.filter((x) => x.succeeded).length;
const byKind = (o: Outcome[]) =>
  Object.fromEntries([...new Set(o.map((x) => x.kind))].map((kd) => [kd, { cases: o.filter((x) => x.kind === kd).length, succeeded: count(o.filter((x) => x.kind === kd)) }]));

const summary = {
  date: new Date().toISOString(),
  cases_per_group: N,
  seed: SEED,
  threat_model:
    "attacker holds the honest supplier's ECDSA private key (as a quantum computer would recover it), their own ML-DSA-87 key and copies of every real pledge and confirmation; not the supplier's or customer's ML-DSA-87 secret keys",
  verifier: "real ML-DSA-87 signatures over the QoreX signArbitrary bytes (noble post-quantum); local stand-in for 0x0a01 accepts exactly what noble verifies",
  classic_ecdsa: {
    honest_suppliers_framed: count(R.classic.framed),
    fake_invoices_funded: count(R.classic.fake),
    real_double_pledges_caught: count(R.classic.real),
  },
  lien_ml_dsa_87: {
    honest_suppliers_framed: count(R.lien.framed),
    fake_invoices_funded: count(R.lien.fake),
    real_double_pledges_caught: count(R.lien.real),
    framing_by_kind: byKind(R.lien.framed),
    fake_by_kind: byKind(R.lien.fake),
    real_by_kind: byKind(R.lien.real),
  },
};
console.log(JSON.stringify(summary, null, 2));
mkdirSync("../docs/runs", { recursive: true });
const file = `../docs/runs/${summary.date.slice(0, 10)}-eval${N === 50 ? "" : `-${N}`}.json`;
writeFileSync(file, JSON.stringify(summary, null, 2) + "\n");
console.log(`wrote ${file}`);
