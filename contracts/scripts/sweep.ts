/** Register a receiving wallet's PQC key (first tx must be this), then send QOR on, keeping a fee reserve.
 *  npx tsx scripts/sweep.ts <keys-name> <to qor1...> <amount uqor> */
import { readFileSync } from "node:fs";
import { StargateClient } from "@cosmjs/stargate";
import { hexToBytes } from "viem";
import { EthNativeSigner, buildRegisterPqcKeyMsg, fetchPqcStatus, signProofOfPossession, unifiedAccountFromSeed } from "@qorechain/sdk";
const [name, to, amount] = process.argv.slice(2);
const NET = { chainId: "qorechain-diana", rest: "https://api-testnet.qore.host", rpc: "https://rpc-testnet.qore.host" };
const k = JSON.parse(readFileSync(`keys/${name}.json`, "utf8"));
const acc = await unifiedAccountFromSeed(hexToBytes(k.privateKey), { recoveryCode: k.recoveryCode });
const FEE = { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" };
async function tx(mode: "hybrid" | "classical", messages: any[]) {
  const r = (await (await fetch(`${NET.rest}/cosmos/auth/v1beta1/accounts/${acc.cosmos}`)).json()) as any;
  const a = r.account?.base_account ?? r.account;
  const signer = new EthNativeSigner(acc, { signMode: mode, rest: NET.rest });
  const t = await StargateClient.connect(NET.rpc);
  try {
    return (await signer.signAndBroadcast(t, { chainId: NET.chainId, accountNumber: BigInt(a.account_number), sequence: BigInt(a.sequence ?? 0), fee: FEE, messages })).transactionHash;
  } finally {
    t.disconnect();
  }
}
if (!(await fetchPqcStatus({ rest: NET.rest, address: acc.cosmos })).registered) {
  const proof = signProofOfPossession({ chainId: NET.chainId, account: acc.cosmos, keypair: acc.pqc });
  console.log(`${name}: registered ${await tx("classical", [buildRegisterPqcKeyMsg(acc.cosmos, { pqcKeypair: acc.pqc, proofOfPossession: proof })])}`);
  await new Promise((r) => setTimeout(r, 8000));
}
const h = await tx("hybrid", [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: acc.cosmos, toAddress: to, amount: [{ denom: "uqor", amount }] } }]);
console.log(`${name}: sent ${Number(amount) / 1e6} QOR to ${to}: ${h}`);
process.exit(0);
