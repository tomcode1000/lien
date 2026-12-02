/**
 * live.ts - run Lien on the QoreChain diana testnet and record every step.
 *
 *   npx tsx scripts/live.ts keys      create any missing throwaway accounts (keys/accounts.json, git-ignored)
 *   npx tsx scripts/live.ts status    balances, PQC keys and windows
 *   npx tsx scripts/live.ts fund      supplier registers its key, then sends test QOR to the others
 *   npx tsx scripts/live.ts register  every other account registers its ML-DSA-87 key
 *   npx tsx scripts/live.ts deploy    deploy LienRegistry and ClassicLien (deployer: lenderA)
 *   npx tsx scripts/live.ts windows   open a window per account, scoped to the two contracts
 *   npx tsx scripts/live.ts demo      the recorded story (docs/runs/<date>-live-demo.json)
 *
 * Every account is a raw secp256k1 key whose ML-DSA-87 key comes from a SEPARATE QRC1
 * recovery code, so a leaked private key alone does not give the post-quantum key.
 * Testnet only. Test QOR has no value.
 */
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { StargateClient } from "@cosmjs/stargate";
import {
  EthNativeSigner,
  buildRegisterPqcKeyMsg,
  fetchPqcStatus,
  generatePqcRecoveryCode,
  openEvmWindowMsg,
  signProofOfPossession,
  unifiedAccountFromSeed,
  type UnifiedAccount,
} from "@qorechain/sdk";
import { evmWindowStatus } from "@qorechain/evm";
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import {
  createPublicClient,
  createWalletClient,
  defineChain,
  http,
  parseEther,
  formatEther,
  bytesToHex,
  hexToBytes,
  decodeEventLog,
  encodeFunctionData,
  type Abi,
  type Hex,
  type Address,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";

const NET = {
  chainId: "qorechain-diana",
  rest: "https://api-testnet.qore.host",
  rpc: "https://rpc-testnet.qore.host",
  evm: "https://evm-testnet.qore.host",
  explorer: "https://explore.qore.network",
};
const chain = defineChain({
  id: 9800,
  name: "QoreChain diana",
  nativeCurrency: { name: "QOR", symbol: "QOR", decimals: 18 },
  rpcUrls: { default: { http: [NET.evm] } },
});
const pub = createPublicClient({ chain, transport: http(NET.evm) });

const KEYS = "keys/accounts.json";
const STATE = "../docs/runs/live-state.json"; // public: addresses and tx hashes only
const ROLES = ["supplier", "customer", "lenderA", "lenderB", "attacker"] as const;
type Role = (typeof ROLES)[number];
type Stored = Partial<Record<Role, { privateKey: Hex; recoveryCode: string }>>;

const DEPOSIT = parseEther("3");
const FACE = parseEther("2");
const ADVANCE = parseEther("1");

const loadKeys = (): Stored => (existsSync(KEYS) ? JSON.parse(readFileSync(KEYS, "utf8")) : {});
async function accountOf(role: Role): Promise<UnifiedAccount> {
  const k = loadKeys()[role];
  if (!k) throw new Error(`no key for ${role}: run keys`);
  return unifiedAccountFromSeed(hexToBytes(k.privateKey), { recoveryCode: k.recoveryCode });
}
const evmAccount = (r: Role) => privateKeyToAccount(loadKeys()[r]!.privateKey);
const state = (): Record<string, any> => (existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {});
function saveState(patch: Record<string, any>) {
  mkdirSync("../docs/runs", { recursive: true });
  writeFileSync(STATE, JSON.stringify({ ...state(), ...patch }, null, 2) + "\n");
}
function artifact(name: string): { abi: Abi; bytecode: Hex } {
  const a = JSON.parse(readFileSync(`artifacts/contracts/${name}.sol/${name}.json`, "utf8"));
  return { abi: a.abi, bytecode: a.bytecode };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const json = (v: unknown) => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === "bigint" ? x.toString() : x)));

async function accountSequence(address: string) {
  const res = await fetch(`${NET.rest}/cosmos/auth/v1beta1/accounts/${address}`);
  if (res.status === 404) throw new Error(`${address} has no QOR yet`);
  const body = (await res.json()) as any;
  const acc = body.account?.base_account ?? body.account ?? {};
  return { accountNumber: BigInt(acc.account_number ?? "0"), sequence: BigInt(acc.sequence ?? "0") };
}
const FEE = { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" };
async function nativeTx(acc: UnifiedAccount, mode: "hybrid" | "classical", messages: any[]): Promise<string> {
  const { accountNumber, sequence } = await accountSequence(acc.cosmos);
  const signer = new EthNativeSigner(acc, { signMode: mode, rest: NET.rest });
  const transport = await StargateClient.connect(NET.rpc);
  try {
    const res = await signer.signAndBroadcast(transport, { chainId: NET.chainId, accountNumber, sequence, fee: FEE, messages });
    return res.transactionHash;
  } finally {
    transport.disconnect();
  }
}

// ---------------------------------------------------------------------------------------

async function keys() {
  const k = loadKeys();
  for (const r of ROLES) if (!k[r]) k[r] = { privateKey: bytesToHex(randomBytes(32)), recoveryCode: generatePqcRecoveryCode() };
  mkdirSync("keys", { recursive: true });
  writeFileSync(KEYS, JSON.stringify(k, null, 2));
  const accounts: Record<string, any> = {};
  for (const r of ROLES) {
    const a = await accountOf(r);
    accounts[r] = { evm: a.evm, qor: a.cosmos };
    console.log(`${r.padEnd(9)} ${a.cosmos}  ${a.evm}`);
  }
  saveState({ network: NET.chainId, accounts });
}

async function status() {
  for (const r of ROLES) {
    const a = await accountOf(r);
    const bal = await pub.getBalance({ address: a.evm as Address });
    const pqc = await fetchPqcStatus({ rest: NET.rest, address: a.cosmos }).catch(() => ({ registered: false }) as any);
    const w = await evmWindowStatus({ rest: NET.rest, address: a.cosmos }).catch(() => ({ found: false }) as any);
    console.log(
      `${r.padEnd(9)} ${a.cosmos} ${formatEther(bal).padStart(12)} QOR  pqc:${pqc.registered ? "yes" : "no "}  window:${
        w.found ? `${w.live ? "live" : "dead"} ${w.remainingTxs} txs` : "none"
      }`,
    );
  }
}

async function register(role: Role) {
  const a = await accountOf(role);
  const pqc = await fetchPqcStatus({ rest: NET.rest, address: a.cosmos });
  if (pqc.registered) return console.log(`${role}: key already registered`);
  const proof = signProofOfPossession({ chainId: NET.chainId, account: a.cosmos, keypair: a.pqc });
  const tx = await nativeTx(a, "classical", [buildRegisterPqcKeyMsg(a.cosmos, { pqcKeypair: a.pqc, proofOfPossession: proof })]);
  console.log(`${role}: registered ${tx}`);
  saveState({ [`register_${role}`]: tx });
}

async function fund() {
  await register("supplier");
  await sleep(8000);
  const supplier = await accountOf("supplier");
  const amounts: Partial<Record<Role, string>> = { customer: "1000000", lenderA: "7000000", lenderB: "5000000", attacker: "3000000" }; // uqor
  const msgs = [];
  for (const r of Object.keys(amounts) as Role[]) {
    msgs.push({
      typeUrl: "/cosmos.bank.v1beta1.MsgSend",
      value: { fromAddress: supplier.cosmos, toAddress: (await accountOf(r)).cosmos, amount: [{ denom: "uqor", amount: amounts[r]! }] },
    });
  }
  const tx = await nativeTx(supplier, "hybrid", msgs);
  console.log(`funded customer 1, lenderA 7, lenderB 5, attacker 3 QOR: ${tx}`);
  saveState({ fund_tx: tx });
}

async function registerOthers() {
  for (const r of ROLES.filter((r) => r !== "supplier")) {
    await register(r);
    await sleep(2000);
  }
}

async function openWindow(role: Role, opts: { targets?: Address[]; txs: bigint; value: bigint }) {
  const a = await accountOf(role);
  const maxValue = opts.value + opts.txs * 3_000_000n * 250n; // uqor: value + fee cap per tx (3M gas x 250 gwei)
  const msg = openEvmWindowMsg({ sender: a.cosmos, blocks: 2400n, maxTxs: opts.txs, maxValue, ...(opts.targets ? { allowedTargets: opts.targets } : {}) });
  const tx = await nativeTx(a, "hybrid", [msg]);
  console.log(`${role}: window ${opts.targets ? "scoped to " + opts.targets.join(",") : "unscoped"} ${tx}`);
  return tx;
}

async function deploy() {
  const w = await openWindow("lenderA", { txs: 2n, value: 0n });
  await sleep(9000);
  const wallet = createWalletClient({ chain, transport: http(NET.evm), account: evmAccount("lenderA") });
  const out: Record<string, any> = { deploy_window_tx: w };
  for (const [name, args] of [
    ["LienRegistry", [parseEther("1"), 300n, 600n, NET.chainId]], // min deposit 1 QOR, exit delay 5 min, hold 10 min
    ["ClassicLien", [parseEther("1")]],
  ] as const) {
    const { abi, bytecode } = artifact(name);
    const hash = await wallet.deployContract({ abi, bytecode, args: args as any });
    const r = await pub.waitForTransactionReceipt({ hash });
    console.log(`${name}: ${r.contractAddress} (${hash})`);
    out[name] = { address: r.contractAddress, tx: hash, block: Number(r.blockNumber) };
  }
  saveState(out);
}

async function windows() {
  const s = state();
  const targets = [s.LienRegistry.address, s.ClassicLien.address] as Address[];
  const plan: Partial<Record<Role, { txs: bigint; value: bigint }>> = {
    supplier: { txs: 4n, value: 6_000_000n }, // two deposits
    lenderA: { txs: 7n, value: 2_000_000n }, // two advances, release, reclaim, withdraw
    lenderB: { txs: 5n, value: 2_000_000n }, // fake-invoice attempt, double-pledged advance, withdraw
    attacker: { txs: 4n, value: 0n }, // two framing attempts + spare
  };
  const out: Record<string, string> = {};
  for (const r of Object.keys(plan) as Role[]) {
    out[`window_${r}`] = await openWindow(r, { targets, ...plan[r]! });
    await sleep(2000);
  }
  saveState(out);
}

// ---------------------------------------------------------------------------------------

type Step = { act: string; step: string; ok: boolean; expected: "accepted" | "refused"; tx?: string; block?: number; events?: any[]; error?: string };

async function demo() {
  const s = state();
  const lienAbi = artifact("LienRegistry").abi;
  const classicAbi = artifact("ClassicLien").abi;
  const L = s.LienRegistry.address as Address;
  const C = s.ClassicLien.address as Address;
  const accs = Object.fromEntries(await Promise.all(ROLES.map(async (r) => [r, await accountOf(r)]))) as Record<Role, UnifiedAccount>;
  const addr = (r: Role) => accs[r].evm as Address;
  const steps: Step[] = [];
  let act = "";

  const decode = (abi: Abi, logs: any[]) =>
    logs.flatMap((l) => {
      try {
        const e = decodeEventLog({ abi, data: l.data, topics: l.topics });
        return [{ event: e.eventName, args: json(e.args) }];
      } catch {
        return [];
      }
    });

  /** Send a contract call as a real transaction. Expected refusals are sent too, with a
   *  fixed gas limit, so the reverted transaction is on chain for anyone to inspect. */
  const call = async (step: string, r: Role, to: Address, abi: Abi, fn: string, args: any[], value = 0n, expected: Step["expected"] = "accepted") => {
    const account = evmAccount(r);
    const wallet = createWalletClient({ chain, transport: http(NET.evm), account });
    let reason: string | undefined;
    try {
      await pub.simulateContract({ address: to, abi, functionName: fn, args, value, account });
    } catch (e: any) {
      reason = e.cause?.data?.errorName ?? e.shortMessage ?? String(e.message).split("\n")[0];
    }
    try {
      const data = encodeFunctionData({ abi, functionName: fn, args });
      const hash = await wallet.sendTransaction({ to, data, value, gas: reason ? 2_500_000n : undefined });
      const rc = await pub.waitForTransactionReceipt({ hash });
      const res: Step = { act, step, expected, ok: rc.status === "success", tx: hash, block: Number(rc.blockNumber), events: decode(abi, rc.logs) };
      if (!res.ok) res.error = reason ?? "reverted";
      console.log(`${res.ok ? "OK     " : "REFUSED"} ${step}  ${hash}${res.error ? "  (" + res.error + ")" : ""}`);
      steps.push(res);
    } catch (e: any) {
      const res: Step = { act, step, expected, ok: false, error: reason ?? e.shortMessage ?? String(e.message).split("\n")[0] };
      console.log(`REFUSED ${step}: ${res.error}`);
      steps.push(res);
    }
    await sleep(1500);
  };

  const signedBytes = async (text: string) => (await pub.readContract({ address: L, abi: lienAbi, functionName: "signedBytes", args: [text] })) as Hex;
  const mldsa = async (r: Role, text: string) => bytesToHex(ml_dsa87.sign(hexToBytes(await signedBytes(text)), accs[r].pqc.secretKey));
  const now = BigInt(Math.floor(Date.now() / 1000));
  const invoice = (number: string) => ({ debtor: addr("customer"), number, amount: FACE, dueDate: now + 30n * 86400n });
  const pledge = async (signer: Role, inv: any, lender: Role) => ({
    lender: addr(lender),
    advance: ADVANCE,
    signature: await mldsa(signer, (await pub.readContract({ address: L, abi: lienAbi, functionName: "pledgeText", args: [addr("supplier"), inv, addr(lender), ADVANCE] })) as string),
  });
  const confirmBy = async (signer: Role, inv: any) =>
    mldsa(signer, (await pub.readContract({ address: L, abi: lienAbi, functionName: "confirmText", args: [addr("supplier"), inv] })) as string);
  const id = async (inv: any) => (await pub.readContract({ address: L, abi: lienAbi, functionName: "invoiceIdOf", args: [inv] })) as Hex;
  const supplierKey = bytesToHex(accs.supplier.pqc.publicKey);

  act = "1. An honest invoice is financed";
  await call("supplier posts a 3 QOR deposit on ClassicLien (ECDSA pledges)", "supplier", C, classicAbi, "postDeposit", [], DEPOSIT);
  await call("supplier posts a 3 QOR deposit on LienRegistry (ML-DSA-87 pledges)", "supplier", L, lienAbi, "postDeposit", [], DEPOSIT);
  const inv1 = invoice("INV-4471");
  await call(
    "lenderA funds INV-4471: supplier's pledge + customer's confirmation + never financed",
    "lenderA",
    L,
    lienAbi,
    "fund",
    [addr("supplier"), inv1, await pledge("supplier", inv1, "lenderA"), await confirmBy("customer", inv1), supplierKey],
    ADVANCE,
  );
  await call("lenderA releases the advance to the supplier", "lenderA", L, lienAbi, "release", [await id(inv1)]);

  act = "2. A fake invoice is refused";
  const fake = invoice("INV-9001");
  await call(
    "lenderB is offered INV-9001, 'confirmed' by the supplier's own key instead of the customer's",
    "lenderB",
    L,
    lienAbi,
    "fund",
    [addr("supplier"), fake, await pledge("supplier", fake, "lenderB"), await confirmBy("supplier", fake), supplierKey],
    ADVANCE,
    "refused",
  );

  act = "3. Q-Day: an attacker with the supplier's ECDSA key tries to frame them";
  const classicPledge = async (lender: Role) => {
    const text = (await pub.readContract({ address: C, abi: classicAbi, functionName: "pledgeText", args: [addr("supplier"), await id(inv1), addr(lender), ADVANCE] })) as string;
    return { lender: addr(lender), advance: ADVANCE, signature: await evmAccount("supplier").signMessage({ message: text }) };
  };
  await call(
    "ClassicLien: two pledges forged with the supplier's ECDSA key take the honest supplier's deposit",
    "attacker",
    C,
    classicAbi,
    "proveDoublePledge",
    [addr("supplier"), await id(inv1), await classicPledge("attacker"), await classicPledge("lenderB")],
  );
  await call(
    "LienRegistry: the same forgery (the attacker cannot make the supplier's ML-DSA-87 signature)",
    "attacker",
    L,
    lienAbi,
    "proveDoublePledge",
    [addr("supplier"), inv1, await pledge("attacker", inv1, "attacker"), await pledge("attacker", inv1, "lenderB"), supplierKey],
    0n,
    "refused",
  );
  try {
    const hash = await createWalletClient({ chain, transport: http(NET.evm), account: evmAccount("attacker") }).sendTransaction({ to: addr("lenderB"), value: 1n });
    steps.push({ act, step: "attacker sends QOR outside its window's scope", expected: "refused", ok: true, tx: hash });
  } catch (e: any) {
    steps.push({ act, step: "attacker sends QOR outside its window's scope", expected: "refused", ok: false, error: e.shortMessage ?? String(e.message).split("\n")[0] });
    console.log("REFUSED out-of-scope transfer (EVM window scope)");
  }

  act = "4. A real double pledge is caught";
  const inv2 = invoice("INV-4472");
  await call("lenderA funds INV-4472", "lenderA", L, lienAbi, "fund", [addr("supplier"), inv2, await pledge("supplier", inv2, "lenderA"), await confirmBy("customer", inv2), supplierKey], ADVANCE);
  await call(
    "the supplier ALSO pledges INV-4472 to lenderB; lenderB's funding proves the double pledge",
    "lenderB",
    L,
    lienAbi,
    "fund",
    [addr("supplier"), inv2, await pledge("supplier", inv2, "lenderB"), await confirmBy("customer", inv2), supplierKey],
    ADVANCE,
  );
  await call("lenderA reclaims the held advance for INV-4472", "lenderA", L, lienAbi, "reclaim", [await id(inv2)]);
  await call("lenderB withdraws refund + deposit share", "lenderB", L, lienAbi, "withdraw", []);
  await call("lenderA withdraws advance + deposit share", "lenderA", L, lienAbi, "withdraw", []);

  const read = async (fn: string, args: any[], abi = lienAbi, address = L) => json(await pub.readContract({ address, abi, functionName: fn, args }));
  const record = {
    date: new Date().toISOString(),
    network: NET.chainId,
    evm_chain_id: 9800,
    explorer: NET.explorer,
    contracts: { LienRegistry: L, ClassicLien: C },
    accounts: Object.fromEntries(ROLES.map((r) => [r, { evm: addr(r), qor: accs[r].cosmos }])),
    invoices: { "INV-4471": await id(inv1), "INV-9001": await id(fake), "INV-4472": await id(inv2) },
    steps,
    as_expected: steps.every((x) => (x.expected === "accepted") === x.ok),
    after: {
      classic_supplier_deposit: await read("deposit", [addr("supplier")], classicAbi, C),
      classic_attacker_credit: await read("credit", [addr("attacker")], classicAbi, C),
      lien_supplier: await read("suppliers", [addr("supplier")]),
      lien_supplier_proven_double_pledger: await read("provenDoublePledger", [addr("supplier")]),
      lien_attacker_credit: await read("credit", [addr("attacker")]),
    },
  };
  const file = `../docs/runs/${record.date.slice(0, 10)}-live-demo.json`;
  writeFileSync(file, JSON.stringify(record, null, 2) + "\n");
  console.log(`wrote ${file}; every step as expected: ${record.as_expected}`);
}

const cmds: Record<string, () => Promise<void>> = { keys, status, fund, register: registerOthers, deploy, windows, demo };
const run = cmds[process.argv[2] ?? "status"];
if (!run) {
  console.error(`commands: ${Object.keys(cmds).join(" | ")}`);
  process.exit(1);
}
run()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
