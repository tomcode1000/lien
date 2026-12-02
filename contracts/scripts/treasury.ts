/** Create (once) a receiving wallet for test QOR, stored in keys/treasury.json (git-ignored). */
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { bytesToHex, hexToBytes } from "viem";
import { generatePqcRecoveryCode, unifiedAccountFromSeed } from "@qorechain/sdk";
const name = process.argv[2] ?? "treasury";
const F = `keys/${name}.json`;
if (!existsSync(F)) {
  mkdirSync("keys", { recursive: true });
  writeFileSync(F, JSON.stringify({ privateKey: bytesToHex(randomBytes(32)), recoveryCode: generatePqcRecoveryCode() }, null, 2));
}
const k = JSON.parse(readFileSync(F, "utf8"));
const a = await unifiedAccountFromSeed(hexToBytes(k.privateKey), { recoveryCode: k.recoveryCode });
console.log(`${name}  ${a.cosmos}  ${a.evm}`);
process.exit(0);
