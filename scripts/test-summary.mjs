// Runs the contract tests and writes docs/assets/test-summary.json (a shields.io endpoint).
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
const out = execSync("npx hardhat test", { cwd: new URL("../contracts", import.meta.url), encoding: "utf8" });
const passing = Number(/(\d+) passing/.exec(out)?.[1] ?? 0);
const failing = Number(/(\d+) failing/.exec(out)?.[1] ?? 0);
const summary = { schemaVersion: 1, label: "tests", message: `${passing} passing${failing ? `, ${failing} failing` : ""}`, color: failing ? "red" : "brightgreen" };
writeFileSync(new URL("../docs/assets/test-summary.json", import.meta.url), JSON.stringify(summary, null, 2) + "\n");
console.log(summary.message);
