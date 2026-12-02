import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { keccak256, parseEther, zeroAddress, encodeAbiParameters } from "viem";

import { PQC_KEY_STATUS, PQC_VERIFY } from "./helpers.js";
import { ADVANCE, BURN, DEPOSIT, EXIT_DELAY, HOLD, attackerKey, customerKey, rotatedKey, setup, supplierKey } from "./fixture.js";

describe("Lien: supplier account", () => {
  it("posts a deposit and pins the supplier's on-chain ML-DSA-87 key", async () => {
    const { lien, supplier, registerKey, viem } = await setup();
    await registerKey(supplier.account.address, supplierKey);
    await viem.assertions.emitWithArgs(lien.write.postDeposit({ value: DEPOSIT, account: supplier.account }), lien, "DepositPosted", [
      supplier.account.address,
      keccak256(supplierKey.publicKey),
      DEPOSIT,
    ]);
    const s = await lien.read.suppliers([supplier.account.address]);
    assert.equal(s[0], keccak256(supplierKey.publicKey));
    assert.equal(s[1], DEPOSIT);
  });

  for (const [name, proven, alg, err] of [
    ["no registered key", null, 1, "NoProvenPqcKey"],
    ["a key without proof of possession", false, 1, "NoProvenPqcKey"],
    ["a key of another algorithm", true, 2, "NoProvenPqcKey"],
  ] as const) {
    it(`refuses ${name}`, async () => {
      const { lien, supplier, registerKey, viem } = await setup();
      if (proven !== null) await registerKey(supplier.account.address, supplierKey, proven, alg);
      await viem.assertions.revertWithCustomError(lien.write.postDeposit({ value: DEPOSIT, account: supplier.account }), lien, err);
    });
  }

  it("refuses a key of the wrong length", async () => {
    const { lien, supplier, keyStatus, viem } = await setup();
    await keyStatus.write.setKey([supplier.account.address, true, 1, "0x1234", true]);
    await viem.assertions.revertWithCustomError(lien.write.postDeposit({ value: DEPOSIT, account: supplier.account }), lien, "NoProvenPqcKey");
  });

  it("refuses a deposit below the minimum, and a second account", async () => {
    const { lien, supplier, registerKey, open, viem } = await setup();
    await registerKey(supplier.account.address, supplierKey);
    await viem.assertions.revertWithCustomError(
      lien.write.postDeposit({ value: parseEther("0.5"), account: supplier.account }),
      lien,
      "DepositTooSmall",
    );
    await open();
    await viem.assertions.revertWithCustomError(lien.write.postDeposit({ value: DEPOSIT, account: supplier.account }), lien, "AccountExists");
  });

  it("fails closed when the key-status precompile is not active", async () => {
    const { lien, supplier, networkHelpers, viem } = await setup();
    await networkHelpers.setCode(PQC_KEY_STATUS, "0x");
    await viem.assertions.revertWithCustomError(lien.write.postDeposit({ value: DEPOSIT, account: supplier.account }), lien, "PrecompileInactive");
  });

  it("tops up the deposit", async () => {
    const { lien, supplier, open } = await setup();
    await open();
    await lien.write.topUp({ value: parseEther("5"), account: supplier.account });
    assert.equal((await lien.read.suppliers([supplier.account.address]))[1], DEPOSIT + parseEther("5"));
  });

  it("top-up without an account reverts", async () => {
    const { lien, outsider, viem } = await setup();
    await viem.assertions.revertWithCustomError(lien.write.topUp({ value: 1n, account: outsider.account }), lien, "NoAccount");
  });
});

describe("Lien: what people sign is readable and bound to this registry", () => {
  it("the pledge text names the invoice, customer, supplier, lender, advance and registry", async () => {
    const { lien, supplier, lenderA, invoice } = await setup();
    const inv = invoice();
    const text = await lien.read.pledgeText([supplier.account.address, inv, lenderA.account.address, ADVANCE]);
    assert.match(text, /^Lien v1: I pledge this invoice\n/);
    assert.ok(text.includes("invoice: INV-4471"));
    assert.ok(text.includes(`lender: ${lenderA.account.address.toLowerCase()}`));
    assert.ok(text.includes(`advance (wei): ${ADVANCE}`));
    assert.ok(text.includes(`registry: ${lien.address.toLowerCase()}`));
  });

  it("signed bytes carry the QoreX prefix for this chain", async () => {
    const { lien, toHex } = await setup();
    assert.equal(await lien.read.signedBytes(["hi"]), toHex("qorechain-msg-v1|qorechain-diana|hi"));
  });

  it("the invoice fingerprint is the domain-tagged hash of its fields", async () => {
    const { lien, invoice } = await setup();
    const inv = invoice();
    const expected = keccak256(
      encodeAbiParameters(
        [{ type: "string" }, { type: "address" }, { type: "string" }, { type: "uint256" }, { type: "uint64" }],
        ["LIEN/v1/invoice", inv.debtor, inv.number, inv.amount, inv.dueDate],
      ),
    );
    assert.equal(await lien.read.invoiceIdOf([inv]), expected);
    assert.notEqual(await lien.read.invoiceIdOf([invoice("INV-4472")]), expected);
  });
});

describe("Lien: funding an invoice", () => {
  it("funds with a real pledge and the customer's confirmation, and holds the advance", async () => {
    const { lien, supplier, lenderA, invoice, open, fundAs, viem } = await setup();
    await open();
    const inv = invoice();
    const id = await lien.read.invoiceIdOf([inv]);
    await viem.assertions.emitWithArgs(fundAs(lenderA, inv), lien, "Financed", [id, supplier.account.address, lenderA.account.address, ADVANCE]);
    const f = await lien.read.financings([id]);
    assert.equal(f[1].toLowerCase(), lenderA.account.address);
    assert.equal(await lien.read.held([supplier.account.address]), ADVANCE);
    assert.equal(await lien.read.earnings([supplier.account.address]), 0n);
  });

  it("refuses a FAKE invoice: no confirmation from the customer", async () => {
    const { lien, supplier, lenderA, invoice, open, pledge, viem } = await setup();
    await open();
    const inv = invoice();
    await viem.assertions.revertWithCustomError(
      lien.write.fund([supplier.account.address, inv, await pledge(supplierKey, inv, lenderA.account.address), "0x", supplierKey.publicKey], {
        value: ADVANCE,
        account: lenderA.account,
      }),
      lien,
      "BadSignature",
    );
  });

  it("refuses a confirmation the supplier forged with their own key", async () => {
    const { lien, supplier, lenderA, invoice, open, pledge, confirm, viem } = await setup();
    await open();
    const inv = invoice();
    await viem.assertions.revertWithCustomError(
      lien.write.fund(
        [supplier.account.address, inv, await pledge(supplierKey, inv, lenderA.account.address), await confirm(inv, supplierKey), supplierKey.publicKey],
        { value: ADVANCE, account: lenderA.account },
      ),
      lien,
      "BadSignature",
    );
  });

  it("refuses an invoice whose 'customer' has no proven key on chain", async () => {
    const { lien, supplier, lenderA, outsider, invoice, open, pledge, viem } = await setup();
    await open();
    const inv = invoice("INV-9", parseEther("5"), outsider.account.address);
    await viem.assertions.revertWithCustomError(
      lien.write.fund([supplier.account.address, inv, await pledge(supplierKey, inv, lenderA.account.address), "0x", supplierKey.publicKey], {
        value: ADVANCE,
        account: lenderA.account,
      }),
      lien,
      "NoProvenPqcKey",
    );
  });

  it("refuses a customer confirmation for a different invoice", async () => {
    const { lien, supplier, lenderA, invoice, open, pledge, confirm, viem } = await setup();
    await open();
    const inv = invoice();
    const other = invoice("INV-4472");
    await viem.assertions.revertWithCustomError(
      lien.write.fund([supplier.account.address, inv, await pledge(supplierKey, inv, lenderA.account.address), await confirm(other), supplierKey.publicKey], {
        value: ADVANCE,
        account: lenderA.account,
      }),
      lien,
      "BadSignature",
    );
  });

  it("refuses a pledge signed with someone else's ML-DSA-87 key", async () => {
    const { lien, supplier, attacker, invoice, open, pledge, confirm, viem } = await setup();
    await open();
    const inv = invoice();
    await viem.assertions.revertWithCustomError(
      lien.write.fund([supplier.account.address, inv, await pledge(attackerKey, inv, attacker.account.address), await confirm(inv), supplierKey.publicKey], {
        value: ADVANCE,
        account: attacker.account,
      }),
      lien,
      "BadSignature",
    );
  });

  it("refuses a public key other than the one pinned for the supplier", async () => {
    const { lien, supplier, attacker, invoice, open, pledge, confirm, viem } = await setup();
    await open();
    const inv = invoice();
    await viem.assertions.revertWithCustomError(
      lien.write.fund([supplier.account.address, inv, await pledge(attackerKey, inv, attacker.account.address), await confirm(inv), attackerKey.publicKey], {
        value: ADVANCE,
        account: attacker.account,
      }),
      lien,
      "WrongKey",
    );
  });

  it("refuses a real pledge used by someone other than the named lender", async () => {
    const { lien, supplier, lenderA, attacker, invoice, open, pledge, confirm, viem } = await setup();
    await open();
    const inv = invoice();
    await viem.assertions.revertWithCustomError(
      lien.write.fund([supplier.account.address, inv, await pledge(supplierKey, inv, lenderA.account.address), await confirm(inv), supplierKey.publicKey], {
        value: ADVANCE,
        account: attacker.account,
      }),
      lien,
      "NotTheLender",
    );
  });

  it("refuses a real signature moved to a different lender or advance", async () => {
    const { lien, supplier, lenderA, attacker, invoice, open, pledge, confirm, viem } = await setup();
    await open();
    const inv = invoice();
    const p = await pledge(supplierKey, inv, lenderA.account.address);
    await viem.assertions.revertWithCustomError(
      lien.write.fund([supplier.account.address, inv, { ...p, lender: attacker.account.address }, await confirm(inv), supplierKey.publicKey], {
        value: ADVANCE,
        account: attacker.account,
      }),
      lien,
      "BadSignature",
    );
    await viem.assertions.revertWithCustomError(
      lien.write.fund([supplier.account.address, inv, { ...p, advance: parseEther("1") }, await confirm(inv), supplierKey.publicKey], {
        value: parseEther("1"),
        account: lenderA.account,
      }),
      lien,
      "BadSignature",
    );
  });

  it("refuses a pledge signed for another registry (domain separation)", async () => {
    const { lien, supplier, lenderA, invoice, open, signText, confirm, viem } = await setup();
    await open();
    const other = await viem.deployContract("LienRegistry", [parseEther("1"), EXIT_DELAY, HOLD, "qorechain-diana"]);
    const inv = invoice();
    const sig = await signText(supplierKey, await other.read.pledgeText([supplier.account.address, inv, lenderA.account.address, ADVANCE]));
    await viem.assertions.revertWithCustomError(
      lien.write.fund(
        [supplier.account.address, inv, { lender: lenderA.account.address, advance: ADVANCE, signature: sig }, await confirm(inv), supplierKey.publicKey],
        { value: ADVANCE, account: lenderA.account },
      ),
      lien,
      "BadSignature",
    );
  });

  it("refuses a pledge signed for another chain (prefix binding)", async () => {
    const { lien, supplier, lenderA, invoice, open, confirm, verifier, viem, toHex } = await setup();
    await open();
    const inv = invoice();
    const { pqSign, pqCheck } = await import("./helpers.js");
    const text = await lien.read.pledgeText([supplier.account.address, inv, lenderA.account.address, ADVANCE]);
    const mainnetBytes = toHex(`qorechain-msg-v1|qorechain-vladi|${text}`);
    const sig = pqSign(supplierKey, mainnetBytes);
    assert.ok(pqCheck(supplierKey.publicKey, sig, mainnetBytes));
    await verifier.write.setValid([supplierKey.publicKey, sig, mainnetBytes]);
    await viem.assertions.revertWithCustomError(
      lien.write.fund(
        [supplier.account.address, inv, { lender: lenderA.account.address, advance: ADVANCE, signature: sig }, await confirm(inv), supplierKey.publicKey],
        { value: ADVANCE, account: lenderA.account },
      ),
      lien,
      "BadSignature",
    );
  });

  it("refuses a wrong payment, a zero advance and an advance above the invoice", async () => {
    const { lien, supplier, lenderA, invoice, open, pledge, confirm, viem } = await setup();
    await open();
    const inv = invoice();
    const p = await pledge(supplierKey, inv, lenderA.account.address);
    const c = await confirm(inv);
    await viem.assertions.revertWithCustomError(
      lien.write.fund([supplier.account.address, inv, p, c, supplierKey.publicKey], { value: ADVANCE - 1n, account: lenderA.account }),
      lien,
      "WrongAdvance",
    );
    const zero = await pledge(supplierKey, inv, lenderA.account.address, 0n);
    await viem.assertions.revertWithCustomError(
      lien.write.fund([supplier.account.address, inv, zero, c, supplierKey.publicKey], { value: 0n, account: lenderA.account }),
      lien,
      "WrongAdvance",
    );
    const big = await pledge(supplierKey, inv, lenderA.account.address, parseEther("6"));
    await viem.assertions.revertWithCustomError(
      lien.write.fund([supplier.account.address, inv, big, c, supplierKey.publicKey], { value: parseEther("6"), account: lenderA.account }),
      lien,
      "WrongAdvance",
    );
  });

  it("refuses an overdue invoice", async () => {
    const { lien, supplier, lenderA, invoice, open, pledge, confirm, networkHelpers, viem } = await setup();
    await open();
    const inv = invoice();
    const p = await pledge(supplierKey, inv, lenderA.account.address);
    const c = await confirm(inv);
    await networkHelpers.time.increaseTo(inv.dueDate);
    await viem.assertions.revertWithCustomError(
      lien.write.fund([supplier.account.address, inv, p, c, supplierKey.publicKey], { value: ADVANCE, account: lenderA.account }),
      lien,
      "InvoiceOverdue",
    );
  });

  it("refuses the same lender funding the same invoice twice", async () => {
    const { lien, lenderA, invoice, open, fundAs, viem } = await setup();
    await open();
    const inv = invoice();
    await fundAs(lenderA, inv);
    await viem.assertions.revertWithCustomError(fundAs(lenderA, inv), lien, "AlreadyFinanced");
  });

  it("refuses funding for a supplier with no account", async () => {
    const { lien, outsider, lenderA, invoice, viem } = await setup();
    const inv = invoice();
    await viem.assertions.revertWithCustomError(
      lien.write.fund([outsider.account.address, inv, { lender: lenderA.account.address, advance: 1n, signature: "0x" }, "0x", "0x"], {
        value: 1n,
        account: lenderA.account,
      }),
      lien,
      "NoAccount",
    );
  });

  it("fails closed when the verify precompile is not active", async () => {
    const { lien, supplier, lenderA, invoice, open, pledge, confirm, networkHelpers, viem } = await setup();
    await open();
    const inv = invoice();
    const p = await pledge(supplierKey, inv, lenderA.account.address);
    const c = await confirm(inv);
    await networkHelpers.setCode(PQC_VERIFY, "0x");
    await viem.assertions.revertWithCustomError(
      lien.write.fund([supplier.account.address, inv, p, c, supplierKey.publicKey], { value: ADVANCE, account: lenderA.account }),
      lien,
      "PrecompileInactive",
    );
  });
});

describe("Lien: a double pledge is caught", () => {
  it("a second lender funding the same invoice is refunded at once and the deposit is split", async () => {
    const { lien, supplier, lenderA, lenderB, invoice, open, fundAs, publicClient, viem } = await setup();
    await open();
    const inv = invoice();
    const id = await lien.read.invoiceIdOf([inv]);
    await fundAs(lenderA, inv);
    const burnBefore = await publicClient.getBalance({ address: BURN });
    await viem.assertions.emitWithArgs(fundAs(lenderB, inv), lien, "DoublePledgeProven", [
      id,
      supplier.account.address,
      lenderA.account.address,
      lenderB.account.address,
      DEPOSIT,
      parseEther("2"),
    ]);
    assert.equal(await lien.read.credit([lenderB.account.address]), parseEther("4") + ADVANCE, "refund + deposit share");
    assert.equal(await lien.read.credit([lenderA.account.address]), parseEther("4"));
    assert.equal((await publicClient.getBalance({ address: BURN })) - burnBefore, parseEther("2"));
    assert.equal(await lien.read.provenDoublePledger([supplier.account.address]), true);
  });

  it("the first lender also gets the held advance back", async () => {
    const { lien, supplier, lenderA, lenderB, invoice, open, fundAs } = await setup();
    await open();
    const inv = invoice();
    const id = await lien.read.invoiceIdOf([inv]);
    await fundAs(lenderA, inv);
    await fundAs(lenderB, inv);
    await lien.write.reclaim([id], { account: lenderA.account });
    assert.equal(await lien.read.credit([lenderA.account.address]), parseEther("4") + ADVANCE);
    assert.equal(await lien.read.held([supplier.account.address]), 0n);
    assert.equal(await lien.read.earnings([supplier.account.address]), 0n, "the cheat collects nothing");
  });

  it("a double pledge made off chain can be proven by either lender", async () => {
    const { lien, supplier, lenderA, lenderB, invoice, open, pledge, viem } = await setup();
    await open();
    const inv = invoice();
    const a = await pledge(supplierKey, inv, lenderA.account.address);
    const b = await pledge(supplierKey, inv, lenderB.account.address, parseEther("3"));
    await viem.assertions.emit(
      lien.write.proveDoublePledge([supplier.account.address, inv, a, b, supplierKey.publicKey], { account: lenderB.account }),
      lien,
      "DoublePledgeProven",
    );
  });

  it("only a named lender can submit the proof (no copying it from the mempool)", async () => {
    const { lien, supplier, lenderA, lenderB, outsider, invoice, open, pledge, viem } = await setup();
    await open();
    const inv = invoice();
    const a = await pledge(supplierKey, inv, lenderA.account.address);
    const b = await pledge(supplierKey, inv, lenderB.account.address);
    await viem.assertions.revertWithCustomError(
      lien.write.proveDoublePledge([supplier.account.address, inv, a, b, supplierKey.publicKey], { account: outsider.account }),
      lien,
      "NotTheLender",
    );
  });

  it("two pledges to the same lender are not a double pledge", async () => {
    const { lien, supplier, lenderA, invoice, open, pledge, viem } = await setup();
    await open();
    const inv = invoice();
    const a = await pledge(supplierKey, inv, lenderA.account.address);
    const a2 = await pledge(supplierKey, inv, lenderA.account.address, parseEther("3"));
    await viem.assertions.revertWithCustomError(
      lien.write.proveDoublePledge([supplier.account.address, inv, a, a2, supplierKey.publicKey], { account: lenderA.account }),
      lien,
      "NotADoublePledge",
    );
  });

  it("a pledge of a different invoice cannot pass as a double pledge", async () => {
    const { lien, supplier, lenderA, lenderB, invoice, open, pledge, viem } = await setup();
    await open();
    const inv = invoice();
    const a = await pledge(supplierKey, inv, lenderA.account.address);
    const b = await pledge(supplierKey, invoice("INV-4472"), lenderB.account.address);
    await viem.assertions.revertWithCustomError(
      lien.write.proveDoublePledge([supplier.account.address, inv, a, b, supplierKey.publicKey], { account: lenderA.account }),
      lien,
      "BadSignature",
    );
  });

  it("a different supplier cannot finance an invoice already financed", async () => {
    const { lien, lenderA, lenderB, outsider, invoice, open, fundAs, registerKey, signText, viem } = await setup();
    await open();
    const inv = invoice();
    await fundAs(lenderA, inv);
    // An outsider opens an account and presents the same invoice as theirs.
    await registerKey(outsider.account.address, rotatedKey);
    await lien.write.postDeposit({ value: DEPOSIT, account: outsider.account });
    const p = {
      lender: lenderB.account.address,
      advance: ADVANCE,
      signature: await signText(rotatedKey, await lien.read.pledgeText([outsider.account.address, inv, lenderB.account.address, ADVANCE])),
    };
    const c = await signText(customerKey, await lien.read.confirmText([outsider.account.address, inv]));
    await viem.assertions.revertWithCustomError(
      lien.write.fund([outsider.account.address, inv, p, c, rotatedKey.publicKey], { value: ADVANCE, account: lenderB.account }),
      lien,
      "AlreadyFinanced",
    );
  });

  it("a closed account cannot be funded or punished twice", async () => {
    const { lien, supplier, lenderA, lenderB, invoice, open, pledge, fundAs, viem } = await setup();
    await open();
    const inv = invoice();
    const a = await pledge(supplierKey, inv, lenderA.account.address);
    const b = await pledge(supplierKey, inv, lenderB.account.address);
    await lien.write.proveDoublePledge([supplier.account.address, inv, a, b, supplierKey.publicKey], { account: lenderA.account });
    await viem.assertions.revertWithCustomError(
      lien.write.proveDoublePledge([supplier.account.address, inv, a, b, supplierKey.publicKey], { account: lenderA.account }),
      lien,
      "AccountClosed",
    );
    await viem.assertions.revertWithCustomError(fundAs(lenderA, invoice("INV-5000")), lien, "AccountClosed");
  });

  it("lenders withdraw what they are owed; nothing owed reverts", async () => {
    const { lien, lenderA, lenderB, outsider, invoice, open, fundAs, publicClient, viem } = await setup();
    await open();
    const inv = invoice();
    await fundAs(lenderA, inv);
    await fundAs(lenderB, inv);
    const before = await publicClient.getBalance({ address: lien.address });
    await lien.write.withdraw({ account: lenderB.account });
    assert.equal(before - (await publicClient.getBalance({ address: lien.address })), parseEther("4") + ADVANCE);
    await viem.assertions.revertWithCustomError(lien.write.withdraw({ account: outsider.account }), lien, "NothingToPay");
  });
});

describe("Lien: a quantum attacker cannot frame an honest supplier", () => {
  it("a forged double pledge (attacker's own ML-DSA key) is refused and the deposit stays", async () => {
    const { lien, supplier, attacker, outsider, invoice, open, pledge, viem } = await setup();
    await open();
    const inv = invoice();
    const a = await pledge(attackerKey, inv, attacker.account.address);
    const b = await pledge(attackerKey, inv, outsider.account.address);
    await viem.assertions.revertWithCustomError(
      lien.write.proveDoublePledge([supplier.account.address, inv, a, b, supplierKey.publicKey], { account: attacker.account }),
      lien,
      "BadSignature",
    );
    assert.equal((await lien.read.suppliers([supplier.account.address]))[1], DEPOSIT);
  });

  it("one real pledge plus one forged pledge is refused", async () => {
    const { lien, supplier, lenderA, attacker, invoice, open, pledge, viem } = await setup();
    await open();
    const inv = invoice();
    const real = await pledge(supplierKey, inv, lenderA.account.address);
    const forged = await pledge(attackerKey, inv, attacker.account.address);
    await viem.assertions.revertWithCustomError(
      lien.write.proveDoublePledge([supplier.account.address, inv, real, forged, supplierKey.publicKey], { account: attacker.account }),
      lien,
      "BadSignature",
    );
  });

  it("a key changed on chain after the deposit cannot rewrite the evidence", async () => {
    const { lien, supplier, lenderA, lenderB, invoice, open, registerKey, pledge, viem } = await setup();
    await open();
    await registerKey(supplier.account.address, rotatedKey); // e.g. after an account takeover
    const inv = invoice();
    const a = await pledge(rotatedKey, inv, lenderA.account.address);
    const b = await pledge(rotatedKey, inv, lenderB.account.address);
    await viem.assertions.revertWithCustomError(
      lien.write.proveDoublePledge([supplier.account.address, inv, a, b, rotatedKey.publicKey], { account: lenderA.account }),
      lien,
      "WrongKey",
    );
  });
});

describe("Lien: releasing advances", () => {
  it("the lender releases early; the advance becomes the supplier's earnings", async () => {
    const { lien, supplier, lenderA, invoice, open, fundAs, viem } = await setup();
    await open();
    const inv = invoice();
    const id = await lien.read.invoiceIdOf([inv]);
    await fundAs(lenderA, inv);
    await viem.assertions.emitWithArgs(lien.write.release([id], { account: lenderA.account }), lien, "Released", [id, supplier.account.address, ADVANCE]);
    assert.equal(await lien.read.earnings([supplier.account.address]), ADVANCE);
    assert.equal(await lien.read.held([supplier.account.address]), 0n);
  });

  it("only the lender can release early, and only once", async () => {
    const { lien, supplier, lenderA, outsider, invoice, open, fundAs, viem } = await setup();
    await open();
    const inv = invoice();
    const id = await lien.read.invoiceIdOf([inv]);
    await fundAs(lenderA, inv);
    await viem.assertions.revertWithCustomError(lien.write.release([id], { account: supplier.account }), lien, "NotTheLender");
    await viem.assertions.revertWithCustomError(lien.write.release([id], { account: outsider.account }), lien, "NotTheLender");
    await lien.write.release([id], { account: lenderA.account });
    await viem.assertions.revertWithCustomError(lien.write.release([id], { account: lenderA.account }), lien, "AlreadySettled");
  });

  it("anyone settles after the hold period, not before", async () => {
    const { lien, supplier, lenderA, outsider, invoice, open, fundAs, networkHelpers, viem } = await setup();
    await open();
    const inv = invoice();
    const id = await lien.read.invoiceIdOf([inv]);
    await fundAs(lenderA, inv);
    await viem.assertions.revertWithCustomError(lien.write.settle([id], { account: outsider.account }), lien, "NotYet");
    await networkHelpers.time.increase(HOLD);
    await lien.write.settle([id], { account: outsider.account });
    assert.equal(await lien.read.earnings([supplier.account.address]), ADVANCE);
  });

  it("settling an unfinanced invoice reverts", async () => {
    const { lien, viem } = await setup();
    await viem.assertions.revertWithCustomError(lien.write.settle([keccak256("0x01")]), lien, "NotFinanced");
  });

  it("a proven double-pledger's held advances never reach them; their lenders reclaim", async () => {
    const { lien, supplier, lenderA, lenderB, invoice, open, fundAs, pledge, networkHelpers, viem } = await setup();
    await open();
    const honest = invoice("INV-1000");
    const honestId = await lien.read.invoiceIdOf([honest]);
    await fundAs(lenderB, honest);
    const inv = invoice();
    const a = await pledge(supplierKey, inv, lenderA.account.address);
    const b = await pledge(supplierKey, inv, lenderB.account.address);
    await lien.write.proveDoublePledge([supplier.account.address, inv, a, b, supplierKey.publicKey], { account: lenderA.account });
    await networkHelpers.time.increase(HOLD);
    await viem.assertions.revertWithCustomError(lien.write.settle([honestId]), lien, "AccountClosed");
    await viem.assertions.revertWithCustomError(lien.write.release([honestId], { account: lenderB.account }), lien, "AccountClosed");
    await lien.write.reclaim([honestId], { account: lenderB.account });
    assert.equal(await lien.read.held([supplier.account.address]), 0n);
  });

  it("reclaim is only for a proven double-pledger's lenders, and only once", async () => {
    const { lien, lenderA, lenderB, outsider, invoice, open, fundAs, viem } = await setup();
    await open();
    const inv = invoice();
    const id = await lien.read.invoiceIdOf([inv]);
    await fundAs(lenderA, inv);
    await viem.assertions.revertWithCustomError(lien.write.reclaim([id], { account: lenderA.account }), lien, "NotProvenCheat");
    await fundAs(lenderB, inv);
    await viem.assertions.revertWithCustomError(lien.write.reclaim([id], { account: outsider.account }), lien, "NotTheLender");
    await lien.write.reclaim([id], { account: lenderA.account });
    await viem.assertions.revertWithCustomError(lien.write.reclaim([id], { account: lenderA.account }), lien, "AlreadySettled");
  });
});

describe("Lien: closing an account and paying out", () => {
  const exitSig = async (ctx: Awaited<ReturnType<typeof setup>>, to: `0x${string}`, nonce = 0n, key = supplierKey) =>
    ctx.signText(key, await ctx.lien.read.exitText([ctx.supplier.account.address, to, nonce]), supplierKey);

  it("closing needs the supplier's ML-DSA-87 signature and waits out the delay", async () => {
    const ctx = await setup();
    const { lien, supplier, outsider, open, networkHelpers, publicClient, viem } = ctx;
    await open();
    const to = outsider.account.address;
    await lien.write.requestExit([to, supplierKey.publicKey, await exitSig(ctx, to)], { account: supplier.account });
    await viem.assertions.revertWithCustomError(lien.write.finalizeExit([supplier.account.address]), lien, "ExitNotReady");
    await networkHelpers.time.increase(EXIT_DELAY);
    const before = await publicClient.getBalance({ address: to });
    await lien.write.finalizeExit([supplier.account.address]);
    assert.equal((await publicClient.getBalance({ address: to })) - before, DEPOSIT);
  });

  it("an exit signed by another key, or redirected, is refused", async () => {
    const ctx = await setup();
    const { lien, supplier, attacker, outsider, open, viem } = ctx;
    await open();
    await viem.assertions.revertWithCustomError(
      lien.write.requestExit([attacker.account.address, supplierKey.publicKey, await exitSig(ctx, attacker.account.address, 0n, attackerKey)], {
        account: supplier.account,
      }),
      lien,
      "BadSignature",
    );
    await viem.assertions.revertWithCustomError(
      lien.write.requestExit([attacker.account.address, supplierKey.publicKey, await exitSig(ctx, outsider.account.address)], {
        account: supplier.account,
      }),
      lien,
      "BadSignature",
    );
  });

  it("no new financing or top-ups while closing, and no second request", async () => {
    const ctx = await setup();
    const { lien, supplier, lenderA, outsider, invoice, open, fundAs, viem } = ctx;
    await open();
    const sig = await exitSig(ctx, outsider.account.address);
    await lien.write.requestExit([outsider.account.address, supplierKey.publicKey, sig], { account: supplier.account });
    await viem.assertions.revertWithCustomError(fundAs(lenderA, invoice()), lien, "ExitPending");
    await viem.assertions.revertWithCustomError(lien.write.topUp({ value: 1n, account: supplier.account }), lien, "ExitPending");
    await viem.assertions.revertWithCustomError(
      lien.write.requestExit([outsider.account.address, supplierKey.publicKey, sig], { account: supplier.account }),
      lien,
      "ExitPending",
    );
  });

  it("cannot close while advances are held", async () => {
    const ctx = await setup();
    const { lien, supplier, lenderA, outsider, invoice, open, fundAs, networkHelpers, viem } = ctx;
    await open();
    const inv = invoice();
    await fundAs(lenderA, inv);
    await lien.write.requestExit([outsider.account.address, supplierKey.publicKey, await exitSig(ctx, outsider.account.address)], {
      account: supplier.account,
    });
    await networkHelpers.time.increase(EXIT_DELAY);
    await viem.assertions.revertWithCustomError(lien.write.finalizeExit([supplier.account.address]), lien, "AdvancesHeld");
    await lien.write.release([await lien.read.invoiceIdOf([inv])], { account: lenderA.account });
    await lien.write.finalizeExit([supplier.account.address]);
  });

  it("a double pledge proven while closing still takes the deposit", async () => {
    const ctx = await setup();
    const { lien, supplier, lenderA, lenderB, outsider, invoice, open, pledge, networkHelpers, viem } = ctx;
    await open();
    await lien.write.requestExit([outsider.account.address, supplierKey.publicKey, await exitSig(ctx, outsider.account.address)], {
      account: supplier.account,
    });
    const inv = invoice();
    await lien.write.proveDoublePledge(
      [supplier.account.address, inv, await pledge(supplierKey, inv, lenderA.account.address), await pledge(supplierKey, inv, lenderB.account.address), supplierKey.publicKey],
      { account: lenderB.account },
    );
    await networkHelpers.time.increase(EXIT_DELAY);
    await viem.assertions.revertWithCustomError(lien.write.finalizeExit([supplier.account.address]), lien, "NoAccount");
  });

  it("finalizing an exit never requested reverts", async () => {
    const { lien, supplier, open, viem } = await setup();
    await open();
    await viem.assertions.revertWithCustomError(lien.write.finalizeExit([supplier.account.address]), lien, "NoAccount");
  });

  const payout = async (ctx: Awaited<ReturnType<typeof setup>>, to: `0x${string}`, amount: bigint, nonce = 0n, key = supplierKey) =>
    ctx.signText(key, await ctx.lien.read.payoutText([ctx.supplier.account.address, to, amount, nonce]), supplierKey);

  it("earnings go only where the supplier's ML-DSA-87 signature says, and cannot be replayed", async () => {
    const ctx = await setup();
    const { lien, supplier, lenderA, outsider, invoice, open, fundAs, publicClient, viem } = ctx;
    await open();
    const i1 = invoice("INV-1");
    const i2 = invoice("INV-2");
    await fundAs(lenderA, i1);
    await fundAs(lenderA, i2);
    await lien.write.release([await lien.read.invoiceIdOf([i1])], { account: lenderA.account });
    await lien.write.release([await lien.read.invoiceIdOf([i2])], { account: lenderA.account });
    const to = outsider.account.address;
    const sig = await payout(ctx, to, ADVANCE);
    const before = await publicClient.getBalance({ address: to });
    await lien.write.payEarnings([supplier.account.address, to, ADVANCE, supplierKey.publicKey, sig]);
    assert.equal((await publicClient.getBalance({ address: to })) - before, ADVANCE);
    await viem.assertions.revertWithCustomError(
      lien.write.payEarnings([supplier.account.address, to, ADVANCE, supplierKey.publicKey, sig]),
      lien,
      "BadSignature",
    );
  });

  it("earnings cannot be paid with a forged signature or above the balance", async () => {
    const ctx = await setup();
    const { lien, supplier, lenderA, attacker, invoice, open, fundAs, viem } = ctx;
    await open();
    const inv = invoice();
    await fundAs(lenderA, inv);
    await lien.write.release([await lien.read.invoiceIdOf([inv])], { account: lenderA.account });
    await viem.assertions.revertWithCustomError(
      lien.write.payEarnings([supplier.account.address, attacker.account.address, ADVANCE, supplierKey.publicKey, await payout(ctx, attacker.account.address, ADVANCE, 0n, attackerKey)]),
      lien,
      "BadSignature",
    );
    await viem.assertions.revertWithCustomError(
      lien.write.payEarnings([supplier.account.address, attacker.account.address, ADVANCE + 1n, supplierKey.publicKey, "0x"]),
      lien,
      "NothingToPay",
    );
  });

  it("a payout to an address that refuses money reverts and keeps the earnings", async () => {
    const ctx = await setup();
    const { lien, supplier, lenderA, invoice, open, fundAs, viem } = ctx;
    await open();
    const rejecter = await viem.deployContract("RejectEther");
    const inv = invoice();
    await fundAs(lenderA, inv);
    await lien.write.release([await lien.read.invoiceIdOf([inv])], { account: lenderA.account });
    await viem.assertions.revertWithCustomError(
      lien.write.payEarnings([supplier.account.address, rejecter.address, ADVANCE, supplierKey.publicKey, await payout(ctx, rejecter.address, ADVANCE)]),
      lien,
      "TransferFailed",
    );
    assert.equal(await lien.read.earnings([supplier.account.address]), ADVANCE);
  });

  it("payEarnings for an unknown supplier reverts", async () => {
    const { lien, outsider, viem } = await setup();
    await viem.assertions.revertWithCustomError(lien.write.payEarnings([outsider.account.address, zeroAddress, 1n, "0x", "0x"]), lien, "NoAccount");
  });
});
