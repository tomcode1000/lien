/**
 * npm run demo: the whole Lien story in one minute, on a local chain, no wallet, no tokens.
 * Real ML-DSA-87 signatures (noble post-quantum) over the exact bytes QoreX signs. The local
 * chain has no QoreChain precompiles, so a stand-in at 0x…0a01 accepts exactly what noble's
 * verifier accepts; the recorded testnet run (docs/runs/) uses the real precompile.
 */
import { network } from "hardhat";
import { formatEther, keccak256, parseEther, toHex, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

import { PQC_KEY_STATUS, PQC_VERIFY, pqCheck, pqKey, pqSign, type PqKey } from "../test/helpers.js";

const C = { dim: "\x1b[2m", green: "\x1b[32m", red: "\x1b[31m", bold: "\x1b[1m", reset: "\x1b[0m" };
const say = (s: string) => console.log(s);
const ok = (s: string) => say(`  ${C.green}✔ ${s}${C.reset}`);
const no = (s: string, why: string) => say(`  ${C.red}✘ ${s}${C.reset} ${C.dim}(${why})${C.reset}`);
const act = (s: string) => say(`\n${C.bold}${s}${C.reset}`);

const { viem, networkHelpers } = await network.connect();
const pc = await viem.getPublicClient();
const [deployer, customer, lenderA, lenderB, attacker] = await viem.getWalletClients();

// Precompile stand-ins
const v = await viem.deployContract("MockPqcVerify");
const k = await viem.deployContract("MockPqcKeyStatus");
await networkHelpers.setCode(PQC_VERIFY, (await pc.getCode({ address: v.address }))!);
await networkHelpers.setCode(PQC_KEY_STATUS, (await pc.getCode({ address: k.address }))!);
const verifier = await viem.getContractAt("MockPqcVerify", PQC_VERIFY);
const keyStatus = await viem.getContractAt("MockPqcKeyStatus", PQC_KEY_STATUS);

// The supplier: an ECDSA account (as everywhere today) plus an ML-DSA-87 key registered on chain.
const supplier = privateKeyToAccount(keccak256(toHex("lien-demo-supplier")));
await deployer.sendTransaction({ to: supplier.address, value: parseEther("50") });
const supplierPq = pqKey(11);
const customerPq = pqKey(12);
const attackerPq = pqKey(13);
await keyStatus.write.setKey([supplier.address, true, 1, supplierPq.publicKey, true]);
await keyStatus.write.setKey([customer.account.address, true, 1, customerPq.publicKey, true]);

const lien = await viem.deployContract("LienRegistry", [parseEther("1"), 3600n, 3600n, "qorechain-diana"]);
const classic = await viem.deployContract("ClassicLien", [parseEther("1")]);
const now = BigInt((await pc.getBlock()).timestamp);

const sign = async (key: PqKey, text: string, against: PqKey) => {
  const bytes = (await lien.read.signedBytes([text])) as Hex;
  const sig = pqSign(key, bytes);
  if (pqCheck(against.publicKey, sig, bytes)) await verifier.write.setValid([against.publicKey, sig, bytes]);
  return sig;
};
const invoice = (n: string) => ({ debtor: customer.account.address, number: n, amount: parseEther("5"), dueDate: now + 30n * 86400n });
const pledge = async (key: PqKey, inv: any, lender: Address) => ({
  lender,
  advance: parseEther("4"),
  signature: await sign(key, await lien.read.pledgeText([supplier.address, inv, lender, parseEther("4")]), supplierPq),
});
const confirm = async (key: PqKey, inv: any) => sign(key, await lien.read.confirmText([supplier.address, inv]), customerPq);
const attempt = async (label: string, p: Promise<unknown>) => {
  try {
    await p;
    ok(label);
    return true;
  } catch (e: any) {
    no(label, e.cause?.data?.errorName ?? e.details ?? e.shortMessage ?? "reverted");
    return false;
  }
};

say(`${C.bold}Lien: an invoice can be financed once.${C.reset}`);
say(`${C.dim}Supplier ${supplier.address}, customer ${customer.account.address}${C.reset}`);
await classic.write.postDeposit({ value: parseEther("10"), account: supplier });
await lien.write.postDeposit({ value: parseEther("10"), account: supplier });
say(`${C.dim}The supplier posted a 10 QOR deposit in each registry.${C.reset}`);

act("1. An honest invoice is financed");
const inv1 = invoice("INV-4471");
say(`${C.dim}${(await lien.read.pledgeText([supplier.address, inv1, lenderA.account.address, parseEther("4")])).replace(/\n/g, "\n  ")}${C.reset}`);
await attempt(
  "Lender A funds INV-4471: supplier's pledge + customer's confirmation + never financed before",
  lien.write.fund([supplier.address, inv1, await pledge(supplierPq, inv1, lenderA.account.address), await confirm(customerPq, inv1), supplierPq.publicKey], {
    value: parseEther("4"),
    account: lenderA.account,
  }),
);

act("2. A fake invoice is refused");
const fake = invoice("INV-9001");
await attempt(
  "Lender B funds INV-9001, 'confirmed' by the supplier's own key instead of the customer's",
  lien.write.fund([supplier.address, fake, await pledge(supplierPq, fake, lenderB.account.address), await confirm(supplierPq, fake), supplierPq.publicKey], {
    value: parseEther("4"),
    account: lenderB.account,
  }),
);

act("3. Q-Day: an attacker recovered the supplier's ECDSA key and tries to frame them");
const id1 = await lien.read.invoiceIdOf([inv1]);
const forgeEcdsa = async (lender: Address) => ({
  lender,
  advance: parseEther("4"),
  signature: await supplier.signMessage({ message: await classic.read.pledgeText([supplier.address, id1, lender, parseEther("4")]) }),
});
await attempt(
  "ClassicLien (ECDSA): two forged pledges take the honest supplier's deposit",
  classic.write.proveDoublePledge([supplier.address, id1, await forgeEcdsa(attacker.account.address), await forgeEcdsa(lenderB.account.address)], {
    account: attacker.account,
  }),
);
say(`  ${C.dim}ClassicLien deposit left: ${formatEther(await classic.read.deposit([supplier.address]))} QOR; attacker owed ${formatEther(await classic.read.credit([attacker.account.address]))} QOR${C.reset}`);
await attempt(
  "LienRegistry (ML-DSA-87): the same forgery",
  lien.write.proveDoublePledge(
    [supplier.address, inv1, await pledge(attackerPq, inv1, attacker.account.address), await pledge(attackerPq, inv1, lenderB.account.address), supplierPq.publicKey],
    { account: attacker.account },
  ),
);
say(`  ${C.dim}LienRegistry deposit left: ${formatEther((await lien.read.suppliers([supplier.address]))[1])} QOR${C.reset}`);

act("4. A real double pledge is caught");
const inv2 = invoice("INV-4472");
const c2 = await confirm(customerPq, inv2);
await attempt(
  "Lender A funds INV-4472",
  lien.write.fund([supplier.address, inv2, await pledge(supplierPq, inv2, lenderA.account.address), c2, supplierPq.publicKey], { value: parseEther("4"), account: lenderA.account }),
);
await attempt(
  "The supplier also pledged INV-4472 to Lender B: B's funding proves the double pledge",
  lien.write.fund([supplier.address, inv2, await pledge(supplierPq, inv2, lenderB.account.address), c2, supplierPq.publicKey], { value: parseEther("4"), account: lenderB.account }),
);
await lien.write.reclaim([await lien.read.invoiceIdOf([inv2])], { account: lenderA.account });
say(`  ${C.dim}Lender A is owed ${formatEther(await lien.read.credit([lenderA.account.address]))} QOR (advance back + deposit share)${C.reset}`);
say(`  ${C.dim}Lender B is owed ${formatEther(await lien.read.credit([lenderB.account.address]))} QOR (refund + deposit share)${C.reset}`);
say(`  ${C.dim}The supplier earned ${formatEther(await lien.read.earnings([supplier.address]))} QOR from the double pledge.${C.reset}`);
say(`\nSame story, recorded on the QoreChain testnet: docs/runs/2026-12-02-live-demo.json`);
