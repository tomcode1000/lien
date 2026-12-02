import { ConnectButton } from "@rainbow-me/rainbowkit";
import { classifyEvmWindowRejection } from "@qorechain/evm";
import { useEffect, useState } from "react";
import { formatEther, isAddress, type Address, type Hex } from "viem";
import { useAccount, useWriteContract } from "wagmi";

import { lienAbi } from "./data/lienAbi.js";
import {
  LIEN,
  RUN,
  addrUrl,
  confirmText,
  decodePacket,
  encodePacket,
  financing,
  invoiceId,
  pledgeText,
  pqcKey,
  qor,
  qorexNative,
  short,
  signWithQoreX,
  supplierState,
  toInvoice,
  txUrl,
  type FinancingView,
  type Packet,
} from "./lien.js";

const run = RUN as any;
const CUSTOMER = run.accounts.customer.evm as Address;
const in30Days = () => new Date(Date.now() + 30 * 86400e3).toISOString().slice(0, 10);
const toUnix = (d: string) => BigInt(Math.floor(new Date(`${d}T00:00:00Z`).getTime() / 1000));
const errText = (e: any) => e?.shortMessage ?? e?.message ?? String(e);

// ---------------------------------------------------------------------------------------
function Checker() {
  const [debtor, setDebtor] = useState<string>(CUSTOMER);
  const [number, setNumber] = useState("INV-5001");
  const [amount, setAmount] = useState("2");
  const [due, setDue] = useState(in30Days);
  const [fingerprint, setFingerprint] = useState<Hex | null>(null);
  const [result, setResult] = useState<{ f: FinancingView | null; cheat?: boolean } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const check = async (id?: Hex) => {
    setBusy(true);
    setError("");
    setResult(null);
    try {
      let fp = id;
      if (!fp) {
        if (!isAddress(debtor)) throw new Error("The customer must be a 0x address.");
        fp = await invoiceId({ debtor: debtor as Address, number, amount: qor(amount), dueDate: toUnix(due) });
      }
      setFingerprint(fp);
      const f = await financing(fp);
      const cheat = f ? (await supplierState(f.supplier)).provenDoublePledger : undefined;
      setResult({ f, cheat });
    } catch (e) {
      setError(errText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="block" id="check">
      <h2>Check an invoice before you lend</h2>
      <p className="sub">No wallet needed. The registry keeps only a fingerprint of each invoice, read live from the testnet.</p>
      <div className="panel">
      <div className="grid4">
        <label>
          Customer (owes the invoice)
          <input value={debtor} onChange={(e) => setDebtor(e.target.value.trim())} spellCheck={false} />
        </label>
        <label>
          Invoice number
          <input value={number} onChange={(e) => setNumber(e.target.value)} />
        </label>
        <label>
          Amount (QOR)
          <input value={amount} onChange={(e) => setAmount(e.target.value)} inputMode="decimal" />
        </label>
        <label>
          Due date
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
      </div>
      <div className="row">
        <button className="primary" disabled={busy} onClick={() => check()}>
          {busy ? "Checking the chain…" : "Check the registry"}
        </button>
        <button className="ghost" disabled={busy} onClick={() => check(run.invoices["INV-4471"] as Hex)}>
          Try INV-4471 (financed once)
        </button>
        <button className="ghost" disabled={busy} onClick={() => check(run.invoices["INV-4472"] as Hex)}>
          Try INV-4472 (pledged twice)
        </button>
      </div>
      {fingerprint && <p className="fingerprint">Fingerprint {fingerprint}</p>}
      {error && <p className="error">{error}</p>}
      {result && !result.f && (
        <div className="verdict good">
          <strong>Never financed</strong>
          You can fund it once the supplier's pledge and the customer's confirmation check out.
        </div>
      )}
      {result?.f && (
        <div className={`verdict ${result.cheat ? "bad" : "warn"}`}>
          <strong>{result.cheat ? "Pledged twice. Do not fund." : "Already financed"}</strong>
          Lender <a href={addrUrl(result.f.lender)}>{short(result.f.lender)}</a> advanced {formatEther(result.f.advance)} QOR
          to supplier <a href={addrUrl(result.f.supplier)}>{short(result.f.supplier)}</a> on{" "}
          {new Date(Number(result.f.fundedAt) * 1000).toUTCString()}.{" "}
          {result.cheat
            ? "This supplier was caught pledging an invoice twice, and their deposit went to the lenders."
            : "A second lender who funds it gets the money back in the same transaction."}
        </div>
      )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------
function Recorded() {
  const acts: Record<string, any[]> = {};
  for (const s of run.steps) (acts[s.act] ??= []).push(s);
  return (
    <section className="block" id="recorded">
      <h2>It already ran on QoreChain</h2>
      <p className="sub">
        Four situations, played on the diana testnet against registry <a href={addrUrl(LIEN)}>{short(LIEN)}</a>. Refused
        attempts were sent as real transactions too, so you can open every one.
      </p>
      <div className="acts">
        {Object.entries(acts).map(([act, steps]) => {
          const [n, ...title] = act.split(". ");
          return (
            <div key={act} className="act">
              <h3>
                <span className="n">{n}</span>
                {title.join(". ")}
              </h3>
              <ul>
                {steps.map((s: any, i: number) => (
                  <li key={i} className={s.ok ? "ok" : "no"}>
                    <span className="tick">{s.ok ? "✓" : "✕"}</span>
                    <span>{s.step}</span>
                    {s.tx ? (
                      <a className="tx" href={txUrl(s.tx)} target="_blank" rel="noreferrer">
                        View
                      </a>
                    ) : (
                      <span />
                    )}
                    {s.error && <span className="why">Refused: {String(s.error).split("\n")[0]}</span>}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------
function windowHint(e: any) {
  const r = classifyEvmWindowRejection(e);
  return r ? `Refused by the EVM window (${r}). Approve a window for the registry in QoreX, then retry.` : errText(e);
}

function Supplier() {
  const { address } = useAccount();
  const { writeContractAsync } = useWriteContract();
  const [state, setState] = useState<Awaited<ReturnType<typeof supplierState>> | null>(null);
  const [deposit, setDeposit] = useState("2");
  const [debtor, setDebtor] = useState("");
  const [number, setNumber] = useState("INV-6001");
  const [amount, setAmount] = useState("2");
  const [due, setDue] = useState(in30Days);
  const [lender, setLender] = useState("");
  const [advance, setAdvance] = useState("1");
  const [text, setText] = useState("");
  const [packet, setPacket] = useState("");
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (address) supplierState(address).then(setState).catch(() => setState(null));
  }, [address]);

  const post = async () => {
    try {
      setMsg("Approve the deposit in QoreX…");
      const h = await writeContractAsync({ address: LIEN, abi: lienAbi, functionName: "postDeposit", value: qor(deposit) });
      setMsg(`Deposit sent: ${h}`);
    } catch (e) {
      setMsg(windowHint(e));
    }
  };

  const pledge = async () => {
    try {
      if (!address) throw new Error("Connect QoreX first.");
      const inv = { debtor: debtor as Address, number, amount: qor(amount), dueDate: toUnix(due) };
      const t = await pledgeText(address, inv, lender as Address, qor(advance));
      setText(t);
      setMsg("QoreX shows you exactly this text. Sign it with your post-quantum key…");
      const { sig } = await signWithQoreX(t);
      const p: Packet = {
        v: 1,
        registry: LIEN,
        supplier: address,
        invoice: { debtor: inv.debtor, number, amount: inv.amount.toString(), dueDate: inv.dueDate.toString() },
        lender: lender as Address,
        advance: qor(advance).toString(),
        pledgeSig: sig,
      };
      setPacket(encodePacket(p));
      setMsg("Signed. Send this packet to your customer to confirm.");
    } catch (e) {
      setMsg(errText(e));
    }
  };

  return (
    <div>
      <p className="muted">
        You need cash before your customer pays. Post a deposit once, then pledge an invoice to one lender. Pledging the same
        invoice twice loses the deposit.
      </p>
      {address && state && (
        <p className="small">
          Your account:{" "}
          {state.exists ? `deposit ${formatEther(state.deposit)} QOR${state.closed ? " (closed)" : ""}` : "no deposit yet"}
        </p>
      )}
      <div className="row">
        <input className="narrow" value={deposit} onChange={(e) => setDeposit(e.target.value)} aria-label="Deposit in QOR" />
        <button onClick={post} disabled={!address}>
          Post deposit (QOR)
        </button>
      </div>
      <div className="grid3">
        <label>
          Customer 0x address
          <input value={debtor} onChange={(e) => setDebtor(e.target.value.trim())} placeholder="0x…" />
        </label>
        <label>
          Invoice number
          <input value={number} onChange={(e) => setNumber(e.target.value)} />
        </label>
        <label>
          Amount (QOR)
          <input value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label>
          Due date
          <input type="date" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <label>
          Lender 0x address
          <input value={lender} onChange={(e) => setLender(e.target.value.trim())} placeholder="0x…" />
        </label>
        <label>
          Advance (QOR)
          <input value={advance} onChange={(e) => setAdvance(e.target.value)} />
        </label>
      </div>
      <button className="primary" onClick={pledge} disabled={!address || !isAddress(debtor) || !isAddress(lender)}>
        Sign the pledge in QoreX
      </button>
      {text && <pre className="signed">{text}</pre>}
      {packet && <textarea readOnly className="packet" value={packet} onFocus={(e) => e.target.select()} />}
      {msg && <p className="small">{msg}</p>}
    </div>
  );
}

function Customer() {
  const [packet, setPacket] = useState("");
  const [text, setText] = useState("");
  const [out, setOut] = useState("");
  const [msg, setMsg] = useState("");
  const show = async () => {
    try {
      const p = decodePacket(packet);
      setText(await confirmText(p.supplier, toInvoice(p.invoice)));
      setMsg("");
    } catch (e) {
      setMsg(`Not a Lien packet: ${errText(e)}`);
    }
  };
  const confirm = async () => {
    try {
      const p = decodePacket(packet);
      const { sig } = await signWithQoreX(text);
      setOut(encodePacket({ ...p, confirmSig: sig }));
      setMsg("Confirmed. Send the packet to the lender.");
    } catch (e) {
      setMsg(errText(e));
    }
  };
  return (
    <div>
      <p className="muted">
        Your supplier wants to borrow against an invoice you owe. Confirm it only if it is real: a lender pays only with your
        signature.
      </p>
      <textarea className="packet" placeholder="Paste the packet from your supplier" value={packet} onChange={(e) => setPacket(e.target.value)} />
      <div className="row">
        <button onClick={show} disabled={!packet}>
          Show me what I am confirming
        </button>
        <button className="primary" onClick={confirm} disabled={!text}>
          Yes, I owe this: sign in QoreX
        </button>
      </div>
      {text && <pre className="signed">{text}</pre>}
      {out && <textarea readOnly className="packet" value={out} onFocus={(e) => e.target.select()} />}
      {msg && <p className="small">{msg}</p>}
    </div>
  );
}

function Lender() {
  const { address } = useAccount();
  const { writeContractAsync } = useWriteContract();
  const [packet, setPacket] = useState("");
  const [checks, setChecks] = useState<{ label: string; ok: boolean }[] | null>(null);
  const [msg, setMsg] = useState("");

  const inspect = async () => {
    setMsg("");
    try {
      const p = decodePacket(packet);
      const inv = toInvoice(p.invoice);
      const s = await supplierState(p.supplier);
      const cust = await pqcKey(inv.debtor);
      const prior = await financing(await invoiceId(inv));
      setChecks([
        { label: `Supplier has a deposit (${formatEther(s.deposit)} QOR) and an open account`, ok: s.exists && !s.closed },
        { label: "Supplier signed the pledge (ML-DSA-87)", ok: !!p.pledgeSig },
        { label: "Customer has a registered, possession-proven ML-DSA-87 key", ok: cust.registered && cust.proven },
        { label: "Customer confirmed the invoice (ML-DSA-87)", ok: !!p.confirmSig },
        {
          label: prior
            ? `Already financed by ${short(prior.lender)}: your funding would be refunded and the deposit forfeited`
            : "Never financed before",
          ok: !prior,
        },
        { label: "The pledge names you as the lender", ok: !!address && address.toLowerCase() === p.lender.toLowerCase() },
      ]);
    } catch (e) {
      setMsg(`Not a Lien packet: ${errText(e)}`);
    }
  };

  const fund = async () => {
    try {
      const p = decodePacket(packet);
      const key = await pqcKey(p.supplier);
      setMsg("The chain re-checks both signatures with pqcVerify. Approve in QoreX…");
      const h = await writeContractAsync({
        address: LIEN,
        abi: lienAbi,
        functionName: "fund",
        args: [
          p.supplier,
          toInvoice(p.invoice),
          { lender: p.lender, advance: BigInt(p.advance), signature: p.pledgeSig! },
          p.confirmSig!,
          key.pubkey,
        ],
        value: BigInt(p.advance),
      });
      setMsg(`Funded: ${h}`);
    } catch (e) {
      setMsg(windowHint(e));
    }
  };

  return (
    <div>
      <p className="muted">
        Paste the packet. Fund only when every check is green; the chain re-checks all of it in the same transaction.
      </p>
      <textarea
        className="packet"
        placeholder="Paste the packet with the supplier's pledge and the customer's confirmation"
        value={packet}
        onChange={(e) => setPacket(e.target.value)}
      />
      <button onClick={inspect} disabled={!packet}>
        Check it
      </button>
      {checks && (
        <ul className="checks">
          {checks.map((c, i) => (
            <li key={i} className={c.ok ? "ok" : "no"}>
              <span className="mark">{c.ok ? "✔" : "✘"}</span> {c.label}
            </li>
          ))}
        </ul>
      )}
      <button className="primary" onClick={fund} disabled={!checks || !address}>
        Fund the advance
      </button>
      {msg && <p className="small">{msg}</p>}
    </div>
  );
}

function UseIt() {
  const [tab, setTab] = useState<"supplier" | "customer" | "lender">("supplier");
  const hasQoreX = typeof window !== "undefined" && !!qorexNative();
  return (
    <section className="block" id="use">
      <div className="row between">
        <h2 style={{ fontSize: 32, fontWeight: 500, margin: 0 }}>Finance an invoice yourself</h2>
        <ConnectButton chainStatus="icon" showBalance={false} />
      </div>
      <p className="sub" style={{ marginTop: 8 }}>
        Three people, three steps. Each one signs in QoreX with a post-quantum key, and the lender's transaction checks all
        of it.
      </p>
      <div className="panel">
        {!hasQoreX && (
          <p className="note">
            Signing needs the <a href="https://qorechain.io/qorex">QoreX wallet</a> on the testnet. The checker and the
            testnet run above work without it.
          </p>
        )}
        <div className="tabs" role="tablist">
          {(["supplier", "customer", "lender"] as const).map((t) => (
            <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? "tab active" : "tab"} onClick={() => setTab(t)}>
              {t === "supplier" ? "1  Supplier pledges" : t === "customer" ? "2  Customer confirms" : "3  Lender funds"}
            </button>
          ))}
        </div>
        {tab === "supplier" ? <Supplier /> : tab === "customer" ? <Customer /> : <Lender />}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------
function HeroInvoice() {
  return (
    <div className="invoice-wrap" aria-hidden="true">
      <div className="invoice">
        <header>
          <div>
            <h2>Invoice INV-4471</h2>
            <div className="from">Supplier to customer, due in 30 days</div>
          </div>
          <div className="from">2 QOR</div>
        </header>
        <table>
          <tbody>
            <tr>
              <td>Supplier's pledge to lender A</td>
              <td>✓ signed</td>
            </tr>
            <tr>
              <td>Customer's confirmation</td>
              <td>✓ signed</td>
            </tr>
            <tr>
              <td>Earlier financing of this invoice</td>
              <td>none</td>
            </tr>
            <tr className="total">
              <td>Advance released</td>
              <td>1 QOR</td>
            </tr>
          </tbody>
        </table>
        <div className="fp">{run.invoices["INV-4471"]}</div>
      </div>
      <div className="stamp">
        Financed once
        <small>a second lender is refunded</small>
      </div>
    </div>
  );
}

export function App() {
  return (
    <>
      <div className="wrap">
        <header className="top">
          <div className="bar">
            <a className="brand" href="#">
              <span className="mark" />
              Lien
            </a>
            <nav className="links">
              <a href="#check">Check an invoice</a>
              <a href="#recorded">Testnet run</a>
              <a href="#use">Finance one</a>
              <a className="gh" href="https://github.com/tomcode1000/lien">GitHub</a>
            </nav>
          </div>
        </header>
      </div>
      <main className="wrap">
        <section className="hero">
          <div>
            <h1>Finance an invoice once.</h1>
            <p className="lede">
              Lenders lose millions to invoices that are fake or financed twice. With Lien, the money moves only when the
              chain sees three things in the same transaction.
            </p>
            <ol className="checks3">
              <li>
                <span className="n">1</span>
                <span>
                  <strong>The supplier pledged it</strong> to you, and to no one else
                </span>
              </li>
              <li>
                <span className="n">2</span>
                <span>
                  <strong>The customer confirmed</strong> they owe it
                </span>
              </li>
              <li>
                <span className="n">3</span>
                <span>
                  <strong>No one financed it before</strong>
                </span>
              </li>
            </ol>
            <div className="row">
              <a className="btn primary" href="#check">
                Check an invoice
              </a>
              <a className="btn" href="#recorded">
                See the testnet run
              </a>
            </div>
            <p className="small" style={{ color: "var(--text-3)", marginTop: 24 }}>
              Every signature is post-quantum (ML-DSA-87), checked on QoreChain, so a stolen classical key cannot forge a
              pledge or frame an honest supplier.
            </p>
          </div>
          <HeroInvoice />
        </section>
        <Checker />
        <Recorded />
        <UseIt />
        <footer className="foot">
          <span>Testnet only. Test QOR has no value.</span>
          <span>
            Registry <a href={addrUrl(LIEN)}>{short(LIEN)}</a> on qorechain-diana | <a href="https://github.com/tomcode1000/lien">Source</a>
          </span>
        </footer>
      </main>
    </>
  );
}
