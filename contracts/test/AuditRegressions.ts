/**
 * Regression tests for the QCAI Stage 1 findings (docs/AUDIT.md maps each finding here).
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseEther } from "viem";

import { PQC_VERIFY } from "./helpers.js";
import { ADVANCE, EXIT_DELAY, setup, supplierKey } from "./fixture.js";

describe("QCAI finding 1 (High): 'missing access control on finalizeExit and payEarnings'", () => {
  it("a stranger calling finalizeExit can only send the deposit to the address the supplier signed", async () => {
    const { lien, supplier, attacker, outsider, open, signText, networkHelpers, publicClient } = await setup();
    await open();
    const to = outsider.account.address;
    const sig = await signText(supplierKey, await lien.read.exitText([supplier.account.address, to, 0n]));
    await lien.write.requestExit([to, supplierKey.publicKey, sig], { account: supplier.account });
    await networkHelpers.time.increase(EXIT_DELAY);
    const before = await publicClient.getBalance({ address: to });
    await lien.write.finalizeExit([supplier.account.address], { account: attacker.account });
    assert.equal((await publicClient.getBalance({ address: to })) - before, parseEther("10"));
  });

  it("a stranger calling payEarnings without the supplier's ML-DSA-87 signature is refused", async () => {
    const { lien, supplier, lenderA, attacker, invoice, open, fundAs, viem } = await setup();
    await open();
    const inv = invoice();
    await fundAs(lenderA, inv);
    await lien.write.release([await lien.read.invoiceIdOf([inv])], { account: lenderA.account });
    await viem.assertions.revertWithCustomError(
      lien.write.payEarnings([supplier.account.address, attacker.account.address, ADVANCE, supplierKey.publicKey, "0x"], {
        account: attacker.account,
      }),
      lien,
      "BadSignature",
    );
  });
});

describe("QCAI finding 2 (Medium): 'precision loss in _forfeit'", () => {
  it("an odd deposit is split with no wei lost: burned + both shares == deposit", async () => {
    const { lien, supplier, lenderA, lenderB, registerKey, invoice, pledge, publicClient } = await setup();
    await registerKey(supplier.account.address, supplierKey);
    const odd = parseEther("10") + 7n;
    await lien.write.postDeposit({ value: odd, account: supplier.account });
    const inv = invoice();
    const burn = "0x000000000000000000000000000000000000dEaD";
    const burnBefore = await publicClient.getBalance({ address: burn });
    await lien.write.proveDoublePledge(
      [supplier.account.address, inv, await pledge(supplierKey, inv, lenderA.account.address), await pledge(supplierKey, inv, lenderB.account.address), supplierKey.publicKey],
      { account: lenderA.account },
    );
    const burned = (await publicClient.getBalance({ address: burn })) - burnBefore;
    const a = await lien.read.credit([lenderA.account.address]);
    const b = await lien.read.credit([lenderB.account.address]);
    assert.equal(burned + a + b, odd);
    assert.ok(b - a <= 1n, "shares differ by at most 1 wei");
  });
});

describe("QCAI finding 3 (Medium): 'unchecked precompile return values'", () => {
  for (const [mode, what] of [
    [0n, "two words instead of one bool"],
    [1n, "the number 2 instead of a bool"],
  ] as const) {
    it(`fails closed when pqcVerify answers ${what}`, async () => {
      const { lien, supplier, lenderA, invoice, open, pledge, confirm, viem, networkHelpers, publicClient } = await setup();
      await open();
      const inv = invoice();
      const p = await pledge(supplierKey, inv, lenderA.account.address);
      const c = await confirm(inv);
      const weird = await viem.deployContract("MockPqcVerifyWeird");
      await networkHelpers.setCode(PQC_VERIFY, (await publicClient.getCode({ address: weird.address }))!);
      const atPrecompile = await viem.getContractAt("MockPqcVerifyWeird", PQC_VERIFY);
      await atPrecompile.write.setMode([mode]);
      await viem.assertions.revertWithCustomError(
        lien.write.fund([supplier.account.address, inv, p, c, supplierKey.publicKey], { value: ADVANCE, account: lenderA.account }),
        lien,
        "PrecompileInactive",
      );
    });
  }
});

describe("QCAI finding 5 (Info): 'front-running in proveDoublePledge'", () => {
  it("a copied proof submitted by anyone but a named lender is refused", async () => {
    const { lien, supplier, lenderA, lenderB, attacker, invoice, open, pledge, viem } = await setup();
    await open();
    const inv = invoice();
    await viem.assertions.revertWithCustomError(
      lien.write.proveDoublePledge(
        [supplier.account.address, inv, await pledge(supplierKey, inv, lenderA.account.address), await pledge(supplierKey, inv, lenderB.account.address), supplierKey.publicKey],
        { account: attacker.account },
      ),
      lien,
      "NotTheLender",
    );
  });
});
