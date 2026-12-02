/**
 * live-fuzz.ts: attack the deployed LienRegistry on the diana testnet, judged by QoreChain's
 * real pqcVerify and pqcKeyStatus precompiles. Every attempt is an eth_call (a simulated
 * transaction): free, nothing changes on chain, and the answer is exactly what a mined
 * transaction would get.
 *
 *   npx tsx scripts/live-fuzz.ts setup     lenderB opens a supplier account (window + 1 QOR deposit)
 *   npx tsx scripts/live-fuzz.ts run [n]   n forgeries per kind (default 50) -> ../docs/runs/<date>-live-fuzz.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import { StargateClient } from "@cosmjs/stargate";
import { EthNativeSigner, openEvmWindowMsg, unifiedAccountFromSeed, type UnifiedAccount } from "@qorechain/sdk";
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { createPublicClient, createWalletClient, defineChain, encodeFunctionData, http, parseEther, bytesToHex, hexToBytes, decodeErrorResult, type Abi, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const NET = { chainId: "qorechain-diana", rest: "https://api-testnet.qore.host", rpc: "https://rpc-testnet.qore.host", evm: "https://evm-testnet.qore.host" };
const chain = defineChain({ id: 9800, name: "diana", nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 }, rpcUrls: { default: { http: [NET.evm] } } });
const pub = createPublicClient({ chain, transport: http(NET.evm) });
const K = JSON.parse(readFileSync("keys/accounts.json", "utf8"));
const S = JSON.parse(readFileSync("../docs/runs/live-state.json", "utf8"));
const L = S.LienRegistry.address as Address;
const abi = JSON.parse(readFileSync("artifacts/contracts/LienRegistry.sol/LienRegistry.json", "utf8")).abi as Abi;
const acct = (r: string) => unifiedAccountFromSeed(hexToBytes(K[r].privateKey), { recoveryCode: K[r].recoveryCode });
const evm = (r: string) => privateKeyToAccount(K[r].privateKey);

let seed = 20261202;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);

async function nativeTx(acc: UnifiedAccount, messages: any[]) {
  const r = (await (await fetch(`${NET.rest}/cosmos/auth/v1beta1/accounts/${acc.cosmos}`)).json()) as any;
  const a = r.account?.base_account ?? r.account;
  const t = await StargateClient.connect(NET.rpc);
  try {
    return (
      await new EthNativeSigner(acc, { signMode: "hybrid", rest: NET.rest }).signAndBroadcast(t, {
        chainId: NET.chainId, accountNumber: BigInt(a.account_number), sequence: BigInt(a.sequence ?? 0),
        fee: { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" }, messages,
      })
    ).transactionHash;
  } finally {
    t.disconnect();
  }
}

async function setup() {
  const b = await acct("lenderB");
  const w = await nativeTx(b, [openEvmWindowMsg({ sender: b.cosmos, blocks: 600n, maxTxs: 2n, maxValue: 1_000_000n + 2n * 3_000_000n * 250n, allowedTargets: [L] })]);
  console.log("window", w);
  await new Promise((r) => setTimeout(r, 9000));
  const wallet = createWalletClient({ chain, transport: http(NET.evm), account: evm("lenderB") });
  const h = await wallet.writeContract({ address: L, abi, functionName: "postDeposit", value: parseEther("1") });
  const rc = await pub.waitForTransactionReceipt({ hash: h });
  console.log("deposit", h, rc.status);
  S.fuzz_supplier = { role: "lenderB", window_tx: w, deposit_tx: h };
  writeFileSync("../docs/runs/live-state.json", JSON.stringify(S, null, 2) + "\n");
}

async function run(n: number) {
  const supplierAcc = await acct("lenderB");
  const customerAcc = await acct("customer");
  const attackerPq = ml_dsa87.keygen(new Uint8Array(32).fill(77));
  const supplier = supplierAcc.evm as Address;
  const lenderA = (await acct("lenderA")).evm as Address;
  const attacker = (await acct("attacker")).evm as Address;
  const supplierKey = bytesToHex(supplierAcc.pqc.publicKey);
  const read = (fn: string, args: any[]) => pub.readContract({ address: L, abi, functionName: fn, args }) as Promise<any>;
  const sign = async (sk: Uint8Array, text: string, prefixOverride?: string) => {
    const bytes = prefixOverride ? new TextEncoder().encode(prefixOverride + text) : hexToBytes(await read("signedBytes", [text]));
    return bytesToHex(ml_dsa87.sign(bytes, sk));
  };
  const now = BigInt(Math.floor(Date.now() / 1000));
  const inv = (i: number) => ({ debtor: customerAcc.evm as Address, number: `FUZZ-${i}`, amount: parseEther("2"), dueDate: now + 30n * 86400n });
  const pledge = async (sk: Uint8Array, invoice: any, lender: Address, advance = parseEther("1"), prefix?: string) => ({
    lender, advance, signature: await sign(sk, await read("pledgeText", [supplier, invoice, lender, advance]), prefix),
  });

  /** eth_call as `from`; returns "accepted" or the custom error name the chain answered with. */
  const simulate = async (from: Address, fn: string, args: any[], value = 0n) => {
    try {
      await pub.call({ account: from, to: L, data: encodeFunctionData({ abi, functionName: fn, args }), value });
      return "accepted";
    } catch (e: any) {
      const data = e?.cause?.data ?? e?.data ?? e?.walk?.((x: any) => x?.data)?.data;
      try {
        return decodeErrorResult({ abi, data }).errorName;
      } catch {
        return (e.shortMessage ?? "reverted").split("\n")[0];
      }
    }
  };

  type Row = { kind: string; outcome: string };
  const rows: Row[] = [];
  const kinds: [string, (i: number) => Promise<[Address, string, any[], bigint?]>][] = [
    ["REAL double pledge (control: must be accepted)", async (i) => [lenderA, "proveDoublePledge", [supplier, inv(i), await pledge(supplierAcc.pqc.secretKey, inv(i), lenderA), await pledge(supplierAcc.pqc.secretKey, inv(i), attacker), supplierKey]]],
    ["forged: both pledges signed by the attacker's ML-DSA key", async (i) => [attacker, "proveDoublePledge", [supplier, inv(i), await pledge(attackerPq.secretKey, inv(i), attacker), await pledge(attackerPq.secretKey, inv(i), lenderA), supplierKey]]],
    ["forged: one real pledge + one by the attacker's key", async (i) => [attacker, "proveDoublePledge", [supplier, inv(i), await pledge(supplierAcc.pqc.secretKey, inv(i), lenderA), await pledge(attackerPq.secretKey, inv(i), attacker), supplierKey]]],
    ["forged: real pledge with the lender rewritten", async (i) => {
      const r = await pledge(supplierAcc.pqc.secretKey, inv(i), lenderA);
      return [attacker, "proveDoublePledge", [supplier, inv(i), r, { ...r, lender: attacker }, supplierKey]];
    }],
    ["forged: real pledge with the advance rewritten", async (i) => {
      const r = await pledge(supplierAcc.pqc.secretKey, inv(i), lenderA);
      return [attacker, "proveDoublePledge", [supplier, inv(i), { ...r, lender: attacker }, { ...r, advance: parseEther("0.5") }, supplierKey]];
    }],
    ["forged: real pledges signed for mainnet (qorechain-vladi prefix)", async (i) => [attacker, "proveDoublePledge", [supplier, inv(i), await pledge(supplierAcc.pqc.secretKey, inv(i), attacker, parseEther("1"), "qorechain-msg-v1|qorechain-vladi|"), await pledge(supplierAcc.pqc.secretKey, inv(i), lenderA, parseEther("1"), "qorechain-msg-v1|qorechain-vladi|"), supplierKey]]],
    ["forged: real signature with one random byte flipped", async (i) => {
      const r = await pledge(supplierAcc.pqc.secretKey, inv(i), lenderA);
      const s = await pledge(supplierAcc.pqc.secretKey, inv(i), attacker);
      const hex = s.signature.slice(2);
      const p = Math.floor(rand() * (hex.length / 2));
      const b = (parseInt(hex.slice(p * 2, p * 2 + 2), 16) ^ (1 + Math.floor(rand() * 255))).toString(16).padStart(2, "0");
      return [attacker, "proveDoublePledge", [supplier, inv(i), r, { ...s, signature: ("0x" + hex.slice(0, p * 2) + b + hex.slice(p * 2 + 2)) as Hex }, supplierKey]];
    }],
    ["forged: real signature truncated", async (i) => {
      const r = await pledge(supplierAcc.pqc.secretKey, inv(i), lenderA);
      const s = await pledge(supplierAcc.pqc.secretKey, inv(i), attacker);
      return [attacker, "proveDoublePledge", [supplier, inv(i), r, { ...s, signature: s.signature.slice(0, 2 + 2 * Math.floor(1 + rand() * 4600)) as Hex }, supplierKey]];
    }],
    ["forged: attacker passes their own public key", async (i) => [attacker, "proveDoublePledge", [supplier, inv(i), await pledge(attackerPq.secretKey, inv(i), attacker), await pledge(attackerPq.secretKey, inv(i), lenderA), bytesToHex(attackerPq.publicKey)]]],
    ["fake invoice: confirmation signed by the supplier, not the customer", async (i) => {
      const p = await pledge(supplierAcc.pqc.secretKey, inv(i), lenderA);
      const c = await sign(supplierAcc.pqc.secretKey, await read("confirmText", [supplier, inv(i)]));
      return [lenderA, "fund", [supplier, inv(i), p, c, supplierKey], parseEther("1")];
    }],
    ["fake invoice: confirmation signed by the attacker's key", async (i) => {
      const p = await pledge(supplierAcc.pqc.secretKey, inv(i), lenderA);
      const c = await sign(attackerPq.secretKey, await read("confirmText", [supplier, inv(i)]));
      return [lenderA, "fund", [supplier, inv(i), p, c, supplierKey], parseEther("1")];
    }],
    ["REAL financing (control: must be accepted)", async (i) => {
      const p = await pledge(supplierAcc.pqc.secretKey, inv(i), lenderA);
      const c = await sign(customerAcc.pqc.secretKey, await read("confirmText", [supplier, inv(i)]));
      return [lenderA, "fund", [supplier, inv(i), p, c, supplierKey], parseEther("1")];
    }],
  ];

  let i = 0;
  for (const [kind, make] of kinds) {
    for (let j = 0; j < n; j++, i++) {
      const [from, fn, args, value] = await make(i);
      rows.push({ kind, outcome: await simulate(from, fn, args, value ?? 0n) });
    }
    const got = rows.filter((r) => r.kind === kind);
    console.log(`${kind}: ${got.filter((r) => r.outcome === "accepted").length}/${got.length} accepted (${[...new Set(got.map((r) => r.outcome))].join(", ")})`);
  }
  const by = Object.fromEntries(kinds.map(([k]) => {
    const g = rows.filter((r) => r.kind === k);
    return [k, { cases: g.length, accepted: g.filter((r) => r.outcome === "accepted").length, answers: Object.fromEntries([...new Set(g.map((r) => r.outcome))].map((o) => [o, g.filter((r) => r.outcome === o).length])) }];
  }));
  const forged = rows.filter((r) => !r.kind.startsWith("REAL"));
  const real = rows.filter((r) => r.kind.startsWith("REAL"));
  const record = {
    date: new Date().toISOString(),
    network: NET.chainId,
    registry: L,
    method: "eth_call against the deployed LienRegistry: QoreChain's real pqcVerify and pqcKeyStatus precompiles judge every signature; nothing is mined",
    supplier, customer: customerAcc.evm, lenderA, attacker,
    forged_or_fake_attempts: forged.length,
    forged_or_fake_accepted: forged.filter((r) => r.outcome === "accepted").length,
    real_controls: real.length,
    real_controls_accepted: real.filter((r) => r.outcome === "accepted").length,
    by_kind: by,
  };
  const file = `../docs/runs/${record.date.slice(0, 10)}-live-fuzz.json`;
  writeFileSync(file, JSON.stringify(record, null, 2) + "\n");
  console.log(`\n${record.forged_or_fake_accepted}/${record.forged_or_fake_attempts} forged or fake accepted; ${record.real_controls_accepted}/${record.real_controls} real accepted -> ${file}`);
}

const [cmd, arg] = process.argv.slice(2);
(cmd === "setup" ? setup() : run(Number(arg ?? 50)))
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e?.shortMessage ?? e?.message ?? e);
    process.exit(1);
  });
