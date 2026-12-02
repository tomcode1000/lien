/**
 * End-to-end check of the app's pledge -> confirm -> fund flow against the live testnet, using
 * the app's own code (src/lien.ts and the router in src/LienApp.tsx). The one stand-in is the
 * QoreX popup: signatures are made with the demo accounts' ML-DSA-87 keys over exactly the bytes
 * QoreX signArbitrary signs ("qorechain-msg-v1|qorechain-diana|" + text). Funding is an eth_call,
 * so nothing is spent. Run (in contracts/): npx tsx scripts/web-flow-check.ts
 */
import { readFileSync } from "node:fs";
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { bytesToHex, encodeFunctionData, hexToBytes, parseEther, type Address } from "viem";
import { unifiedAccountFromSeed } from "@qorechain/sdk";
import { lienAbi } from "../../apps/web/src/data/lienAbi.js";
import { LIEN, client, confirmText, decodePacket, encodePacket, financing, invoiceId, pledgeText, pqcKey, supplierState, toInvoice, type Packet } from "../../apps/web/src/lien.js";

const K = JSON.parse(readFileSync("keys/accounts.json", "utf8"));
const acct = (r: string) => unifiedAccountFromSeed(hexToBytes(K[r].privateKey), { recoveryCode: K[r].recoveryCode });
const qorexSign = (sk: Uint8Array, text: string) => bytesToHex(ml_dsa87.sign(new TextEncoder().encode(`qorechain-msg-v1|qorechain-diana|${text}`), sk));
// The app's router, as in src/LienApp.tsx
const linkTo = (page: string, p?: string) => `#/app/${page}${p ? `?p=${encodeURIComponent(p)}` : ""}`;
const packetFrom = (hash: string) => new URLSearchParams(hash.split("?")[1]).get("p")!;
const step = (ok: boolean, what: string) => { console.log(`${ok ? "PASS" : "FAIL"}  ${what}`); if (!ok) process.exitCode = 1; };

const supplier = await acct("lenderB"); // has an open supplier account on the registry
const customer = await acct("customer");
const lender = await acct("lenderA");

// 1. Supplier: pledge page
const inv = { debtor: customer.evm as Address, number: `FLOW-${Date.now()}`, amount: parseEther("2"), dueDate: BigInt(Math.floor(Date.now() / 1000) + 30 * 86400) };
const pText = await pledgeText(supplier.evm as Address, inv, lender.evm as Address, parseEther("1"));
step(pText.startsWith("Lien v1: I pledge this invoice"), "pledge text comes from the contract and is readable");
const p1: Packet = { v: 1, registry: LIEN, supplier: supplier.evm as Address, invoice: { debtor: inv.debtor, number: inv.number, amount: inv.amount.toString(), dueDate: inv.dueDate.toString() }, lender: lender.evm as Address, advance: parseEther("1").toString(), pledgeSig: qorexSign(supplier.pqc.secretKey, pText) };
const link1 = linkTo("confirm", encodePacket(p1));
console.log(`      link for the customer: ${link1.length} characters`);

// 2. Customer: confirm page opened from that link
const got1 = decodePacket(packetFrom(link1));
step(got1.invoice.number === inv.number && got1.pledgeSig === p1.pledgeSig, "the customer's link carries the invoice and the pledge intact");
const cText = await confirmText(got1.supplier, toInvoice(got1.invoice));
const link2 = linkTo("fund", encodePacket({ ...got1, confirmSig: qorexSign(customer.pqc.secretKey, cText) }));

// 3. Lender: fund page opened from the next link, running the app's checks
const p = decodePacket(packetFrom(link2));
const s = await supplierState(p.supplier);
const cust = await pqcKey(toInvoice(p.invoice).debtor);
const prior = await financing(await invoiceId(toInvoice(p.invoice)));
step(s.exists && !s.closed, `supplier has a deposit at stake (${s.deposit} wei)`);
step(cust.registered && cust.proven, "customer has a registered, possession-proven ML-DSA-87 key");
step(prior === null, "invoice never financed before");
const key = await pqcKey(p.supplier);
step(key.pubkey.length === 2 + 2592 * 2, "supplier's public key read from pqcKeyStatus (2,592 bytes)");

// 4. Fund: the exact call the app sends, simulated on the live chain
const data = encodeFunctionData({ abi: lienAbi, functionName: "fund", args: [p.supplier, toInvoice(p.invoice), { lender: p.lender, advance: BigInt(p.advance), signature: p.pledgeSig! }, p.confirmSig!, key.pubkey] });
let ok = true;
try { await client.call({ account: lender.evm as Address, to: LIEN, data, value: BigInt(p.advance) }); } catch (e: any) { ok = false; console.log(e.shortMessage); }
step(ok, "the lender's fund call is accepted by the live registry (pqcVerify checked both signatures)");

// 5. A tampered link must fail
const tampered = { ...p, advance: parseEther("1.5").toString() };
let refused = false;
try { await client.call({ account: lender.evm as Address, to: LIEN, data: encodeFunctionData({ abi: lienAbi, functionName: "fund", args: [tampered.supplier, toInvoice(tampered.invoice), { lender: tampered.lender, advance: BigInt(tampered.advance), signature: tampered.pledgeSig! }, tampered.confirmSig!, key.pubkey] }), value: BigInt(tampered.advance) }); } catch { refused = true; }
step(refused, "a link edited to ask for a bigger advance is refused");
process.exit(process.exitCode ?? 0);
