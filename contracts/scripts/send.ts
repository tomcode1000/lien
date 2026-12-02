/** Send test QOR from a demo account (keys/accounts.json role): npx tsx scripts/send.ts <role> <to qor1...> <uqor> */
import { readFileSync } from "node:fs";
import { StargateClient } from "@cosmjs/stargate";
import { hexToBytes } from "viem";
import { EthNativeSigner, unifiedAccountFromSeed } from "@qorechain/sdk";
const [role, to, amount] = process.argv.slice(2);
if (!/^qor1[0-9a-z]{38}$/.test(to ?? "")) throw new Error("recipient must be a qor1 address");
const NET = { chainId: "qorechain-diana", rest: "https://api-testnet.qore.host", rpc: "https://rpc-testnet.qore.host" };
const k = JSON.parse(readFileSync("keys/accounts.json", "utf8"))[role];
const acc = await unifiedAccountFromSeed(hexToBytes(k.privateKey), { recoveryCode: k.recoveryCode });
const r = (await (await fetch(`${NET.rest}/cosmos/auth/v1beta1/accounts/${acc.cosmos}`)).json()) as any;
const a = r.account?.base_account ?? r.account;
const t = await StargateClient.connect(NET.rpc);
const res = await new EthNativeSigner(acc, { signMode: "hybrid", rest: NET.rest }).signAndBroadcast(t, {
  chainId: NET.chainId, accountNumber: BigInt(a.account_number), sequence: BigInt(a.sequence ?? 0),
  fee: { amount: [{ denom: "uqor", amount: "100000" }], gas: "800000" },
  messages: [{ typeUrl: "/cosmos.bank.v1beta1.MsgSend", value: { fromAddress: acc.cosmos, toAddress: to, amount: [{ denom: "uqor", amount }] } }],
});
t.disconnect();
console.log(`sent ${Number(amount) / 1e6} QOR from ${role} to ${to}: ${res.transactionHash}`);
process.exit(0);
