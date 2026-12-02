import { createPublicClient, decodeAbiParameters, encodeFunctionData, http, parseEther, toHex, type Address, type Hex } from "viem";
import { qorechainTestnet } from "@qorechain/evm";

import { lienAbi } from "./data/lienAbi.js";
import run from "./data/live-demo.json";

export const CHAIN_ID = "qorechain-diana";
export const EXPLORER = "https://explore.qore.network";
export const LIEN = run.contracts.LienRegistry as Address;
export const CLASSIC = run.contracts.ClassicLien as Address;
export const RUN = run;

export const client = createPublicClient({ chain: qorechainTestnet, transport: http("https://evm-testnet.qore.host") });

export type Invoice = { debtor: Address; number: string; amount: bigint; dueDate: bigint };
export type Packet = {
  v: 1;
  registry: Address;
  supplier: Address;
  invoice: { debtor: Address; number: string; amount: string; dueDate: string };
  lender: Address;
  advance: string;
  pledgeSig?: Hex;
  confirmSig?: Hex;
};

export const toInvoice = (p: Packet["invoice"]): Invoice => ({
  debtor: p.debtor,
  number: p.number,
  amount: BigInt(p.amount),
  dueDate: BigInt(p.dueDate),
});

export const qor = (n: string) => parseEther(n || "0");

export async function invoiceId(inv: Invoice): Promise<Hex> {
  return (await client.readContract({ address: LIEN, abi: lienAbi, functionName: "invoiceIdOf", args: [inv] })) as Hex;
}

export type FinancingView = { supplier: Address; lender: Address; advance: bigint; fundedAt: bigint; settled: boolean };
export async function financing(id: Hex): Promise<FinancingView | null> {
  const f = (await client.readContract({ address: LIEN, abi: lienAbi, functionName: "financings", args: [id] })) as readonly [Address, Address, bigint, bigint, boolean];
  if (f[1] === "0x0000000000000000000000000000000000000000") return null;
  return { supplier: f[0], lender: f[1], advance: f[2], fundedAt: f[3], settled: f[4] };
}

export async function supplierState(addr: Address) {
  const s = (await client.readContract({ address: LIEN, abi: lienAbi, functionName: "suppliers", args: [addr] })) as readonly [Hex, bigint, bigint, Address, bigint, boolean];
  const cheat = (await client.readContract({ address: LIEN, abi: lienAbi, functionName: "provenDoublePledger", args: [addr] })) as boolean;
  return { keyHash: s[0], deposit: s[1], exitAt: s[2], closed: s[5], provenDoublePledger: cheat, exists: s[0] !== `0x${"0".repeat(64)}` };
}

export const pledgeText = (supplier: Address, inv: Invoice, lender: Address, advance: bigint) =>
  client.readContract({ address: LIEN, abi: lienAbi, functionName: "pledgeText", args: [supplier, inv, lender, advance] }) as Promise<string>;
export const confirmText = (supplier: Address, inv: Invoice) =>
  client.readContract({ address: LIEN, abi: lienAbi, functionName: "confirmText", args: [supplier, inv] }) as Promise<string>;

/** The ML-DSA-87 public key registered on chain for an account (pqcKeyStatus precompile). */
export async function pqcKey(account: Address): Promise<{ registered: boolean; proven: boolean; pubkey: Hex }> {
  const data = encodeFunctionData({
    abi: [{ type: "function", name: "pqcKeyStatus", stateMutability: "view", inputs: [{ type: "address" }], outputs: [] }],
    functionName: "pqcKeyStatus",
    args: [account],
  });
  const res = await client.call({ to: "0x0000000000000000000000000000000000000a02", data });
  if (!res.data || res.data.length < 2 + 128 * 2) return { registered: false, proven: false, pubkey: "0x" };
  const [registered, , pubkey, proven] = decodeAbiParameters([{ type: "bool" }, { type: "uint8" }, { type: "bytes" }, { type: "bool" }], res.data);
  return { registered, proven, pubkey };
}

export const b64ToHex = (b64: string): Hex => toHex(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));

// --- QoreX (window.qorex) -------------------------------------------------------------
type QoreXSig = { pq?: { signature: string }; signature?: string };
type QoreXNative = {
  enable(chainId: string): Promise<void>;
  getKey(chainId: string): Promise<{ bech32Address: string; ethereumHexAddress?: string }>;
  signArbitrary(chainId: string, signer: string, data: string): Promise<QoreXSig>;
};
export const qorexNative = (): QoreXNative | undefined => (window as any).qorex?.native;

/** Sign readable text with QoreX; returns the ML-DSA-87 half as hex (what the contract checks). */
export async function signWithQoreX(text: string): Promise<{ signer: string; sig: Hex }> {
  const native = qorexNative();
  if (!native) throw new Error("QoreX is not installed in this browser.");
  await native.enable(CHAIN_ID);
  const key = await native.getKey(CHAIN_ID);
  const out = await native.signArbitrary(CHAIN_ID, key.bech32Address, text);
  if (!out.pq?.signature) throw new Error("QoreX returned no ML-DSA-87 signature.");
  return { signer: key.bech32Address, sig: b64ToHex(out.pq.signature) };
}

export const short = (a: string, n = 6) => (a.length > 2 * n + 2 ? `${a.slice(0, n + 2)}…${a.slice(-n)}` : a);
export const txUrl = (h: string) => `${EXPLORER}/tx/${h}?network=testnet`;
export const addrUrl = (a: string) => `${EXPLORER}/address/${a}?network=testnet`;
export const encodePacket = (p: Packet) => btoa(JSON.stringify(p));
export const decodePacket = (s: string): Packet => JSON.parse(atob(s.trim()));
