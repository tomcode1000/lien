import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { network } from "hardhat";
import { keccak256, parseEther, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

const DEPOSIT = parseEther("10");
const INVOICE = keccak256(toHex("INV-4471"));
// The honest supplier's ECDSA key. In the story a quantum computer recovered it from the
// public key the supplier exposed by sending one transaction. Throwaway test key.
const SUPPLIER_PK = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d" as const;

async function setup() {
  const { viem } = await network.connect();
  const [funder, attacker, accomplice, lender] = await viem.getWalletClients();
  const supplier = privateKeyToAccount(SUPPLIER_PK);
  await funder.sendTransaction({ to: supplier.address, value: parseEther("20") });
  const classic = await viem.deployContract("ClassicLien", [parseEther("1")]);
  await classic.write.postDeposit({ value: DEPOSIT, account: supplier });
  const forge = async (lenderAddr: `0x${string}`, signer = supplier) => {
    const text = await classic.read.pledgeText([supplier.address, INVOICE, lenderAddr, parseEther("4")]);
    return { lender: lenderAddr, advance: parseEther("4"), signature: await signer.signMessage({ message: text }) };
  };
  return { viem, classic, supplier, attacker, accomplice, lender, forge };
}

describe("ClassicLien (control group): ECDSA pledges can be forged", () => {
  it("with the supplier's recovered ECDSA key, an attacker frames an honest supplier and takes the deposit", async () => {
    const { classic, supplier, attacker, accomplice, forge, viem } = await setup();
    // The supplier never pledged anything. The attacker signs two "pledges" with the stolen key.
    await viem.assertions.emit(
      classic.write.proveDoublePledge([supplier.address, INVOICE, await forge(attacker.account.address), await forge(accomplice.account.address)], {
        account: attacker.account,
      }),
      classic,
      "DoublePledgeProven",
    );
    assert.equal(await classic.read.deposit([supplier.address]), 0n);
    assert.equal(await classic.read.credit([attacker.account.address]), parseEther("4"));
    await classic.write.withdraw({ account: attacker.account });
  });

  it("refuses signatures from a key that is not the supplier's", async () => {
    const { classic, supplier, attacker, accomplice, forge, viem } = await setup();
    const stranger = privateKeyToAccount("0x8b3a350cf5c34c9194ca85829a2df0ec3153be0318b5e2d3348e872092edffba");
    await viem.assertions.revertWithCustomError(
      classic.write.proveDoublePledge(
        [supplier.address, INVOICE, await forge(attacker.account.address, stranger), await forge(accomplice.account.address, stranger)],
        { account: attacker.account },
      ),
      classic,
      "BadSignature",
    );
  });

  it("refuses a malformed signature", async () => {
    const { classic, supplier, attacker, accomplice, forge, viem } = await setup();
    const b = { ...(await forge(accomplice.account.address)), signature: "0x1234" as Hex };
    await viem.assertions.revertWithCustomError(
      classic.write.proveDoublePledge([supplier.address, INVOICE, await forge(attacker.account.address), b], { account: attacker.account }),
      classic,
      "BadSignature",
    );
  });

  it("refuses a proof from someone who is not a named lender, and two pledges to one lender", async () => {
    const { classic, supplier, attacker, accomplice, lender, forge, viem } = await setup();
    const a = await forge(attacker.account.address);
    await viem.assertions.revertWithCustomError(
      classic.write.proveDoublePledge([supplier.address, INVOICE, a, await forge(accomplice.account.address)], { account: lender.account }),
      classic,
      "NotTheLender",
    );
    await viem.assertions.revertWithCustomError(
      classic.write.proveDoublePledge([supplier.address, INVOICE, a, a], { account: attacker.account }),
      classic,
      "NotADoublePledge",
    );
  });

  it("refuses a deposit below the minimum and nothing-owed withdrawals", async () => {
    const { classic, lender, viem } = await setup();
    await viem.assertions.revertWithCustomError(classic.write.postDeposit({ value: 1n, account: lender.account }), classic, "DepositTooSmall");
    await viem.assertions.revertWithCustomError(classic.write.withdraw({ account: lender.account }), classic, "NothingToPay");
  });
});
