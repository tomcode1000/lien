import { ConnectButton } from "@rainbow-me/rainbowkit";
import { classifyEvmWindowRejection } from "@qorechain/evm";
import {
  ArrowUpRight,
  BadgeCheck,
  CircleCheck,
  CircleX,
  CornerDownLeft,
  FileSignature,
  Fingerprint,
  Github,
  Landmark,
  Search,
  ShieldAlert,
  Store,
  UserCheck,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatEther, isAddress, type Address, type Hex } from "viem";
import { useAccount, useWriteContract } from "wagmi";

import { lienAbi } from "./data/lienAbi.js";
import { LienApp, parseRoute } from "./LienApp.js";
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
const ICON = { size: 16, strokeWidth: 1.75 } as const;

// ---------------------------------------------------------------------------------------
// Hero: the product as a window, checking a real invoice from the testnet run

const reducedMotion = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

/** True once the element has scrolled into view (and stays true). */
function useInView<T extends HTMLElement>(threshold = 0.35) {
  const ref = useRef<T>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    if (reducedMotion() || typeof IntersectionObserver === "undefined") return setSeen(true);
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setSeen(true), { threshold });
    io.observe(el);
    return () => io.disconnect();
  }, [seen, threshold]);
  return [ref, seen] as const;
}

const QUERY = "INV-4472";
/** The hero sequence: type the invoice, resolve each check, land on the finding, show the verdict. */
function useHeroSequence() {
  const [t, setT] = useState(() => (reducedMotion() ? 99 : 0));
  useEffect(() => {
    if (t >= 99) return;
    // 0-8 typing, then each check takes two ticks (checking -> resolved), then highlight and verdict
    const delay = t < QUERY.length ? 85 : t === QUERY.length ? 380 : 420;
    const id = setTimeout(() => setT((x) => (x >= QUERY.length + 8 ? 99 : x + 1)), t === 0 ? 700 : delay);
    return () => clearTimeout(id);
  }, [t]);
  const typed = QUERY.slice(0, Math.min(t, QUERY.length));
  const k = Math.max(0, t - QUERY.length); // steps after typing
  const rowState = (i: number): "hidden" | "checking" | "done" => (k > i * 2 + 1 || t >= 99 ? "done" : k > i * 2 ? "checking" : "hidden");
  return { typed, done: t >= QUERY.length, rowState, highlight: k >= 7 || t >= 99, verdict: k >= 8 || t >= 99 };
}

function HeroWindow() {
  const seq = useHeroSequence();
  const rows: { icon: ReactNode; title: string; detail: string; badge: ReactNode; active?: boolean }[] = [
    {
      icon: <FileSignature {...ICON} />,
      title: "Supplier's pledge to lender B",
      detail: "ML-DSA-87, checked by pqcVerify",
      badge: <span className="badge ok">Valid</span>,
    },
    {
      icon: <UserCheck {...ICON} />,
      title: "Customer's confirmation",
      detail: "Signed with the customer's own key",
      badge: <span className="badge ok">Valid</span>,
    },
    {
      icon: <Fingerprint {...ICON} />,
      title: "Earlier financing of this invoice",
      detail: "Lender A funded it at 13:39 UTC",
      badge: <span className="badge warn">Found</span>,
      active: true,
    },
  ];
  return (
    <div className="window hero-window" aria-label="Lien checking invoice INV-4472: pledge valid, confirmation valid, earlier financing found">
      <div className="window-bar">
        <Search size={18} strokeWidth={1.75} className="dim" />
        <span className="query">
          {seq.typed}
          {!seq.done && <span className="caret" />}
        </span>
        <span className={seq.done ? "query-dim show" : "query-dim"}>from supplier 0x705f…d76a, 1 QOR advance</span>
        <span className="kbd">Lien</span>
      </div>
      <div className="window-list">
        <div className="list-label">Checks</div>
        {rows.map((r, i) => {
          const s = seq.rowState(i);
          return (
            <div key={r.title} className={`item ${s} ${r.active && seq.highlight ? "active" : ""}`}>
              <span className="icon-circle">{r.icon}</span>
              <span className="item-text">
                <span className="item-title">{r.title}</span>
                <span className="item-detail">{r.detail}</span>
              </span>
              {s === "done" ? r.badge : <span className="badge checking"><span className="spin" /> Checking</span>}
            </div>
          );
        })}
      </div>
      <div className={seq.verdict ? "window-foot show" : "window-foot"}>
        <span className="verdict-inline">
          <ShieldAlert size={15} strokeWidth={1.75} /> Pledged twice. Lender B refunded, deposit split.
        </span>
        <span className="foot-keys">
          Fund <span className="kbd"><CornerDownLeft size={12} /></span>
        </span>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------------------
// Evidence: the eval numbers, counted up when they scroll into view

function CountUp({ to, run }: { to: number; run: boolean }) {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!run) return;
    if (reducedMotion()) return setN(to);
    let raf = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const p = Math.min(1, (now - start) / 1100);
      setN(Math.round(to * (1 - Math.pow(1 - p, 3))));
      if (p < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [run, to]);
  return <>{n}</>;
}

function Evidence() {
  const [ref, seen] = useInView<HTMLDivElement>(0.3);
  const stats = [
    { label: "Honest suppliers framed by forged pledges", ecdsa: 1000, lien: 0, good: "low" },
    { label: "Fake invoices funded", ecdsa: 1000, lien: 0, good: "low", note: "ECDSA version has no customer check" },
    { label: "Real double pledges caught", ecdsa: 1000, lien: 1000, good: "high" },
  ];
  return (
    <section className="section" id="evidence">
      <div className="section-head">
        <h2>Measured, not claimed</h2>
        <p>
          3,000 attack and fraud cases against Lien and against the same registry with today's ECDSA signatures, where an
          attacker holds the supplier's classical key. Then 600 more against the live registry, judged by QoreChain's own
          pqcVerify.{" "}
          <a href="https://github.com/tomcode1000/lien/blob/master/docs/EVAL.md">How it was measured</a>
        </p>
      </div>
      <div className="live-strip">
        <span className="dot" />
        <span>
          Live testnet: <b>0 of 500</b> forged pledges and fake invoices accepted by QoreChain's pqcVerify. <b>100 of 100</b> real
          ones accepted.
        </span>
        <a href="https://github.com/tomcode1000/lien/blob/master/docs/runs/2026-12-02-live-fuzz.json">Run record</a>
      </div>
      <div className="stats" ref={ref}>
        {stats.map((s) => (
          <div key={s.label} className="stat">
            <div className="stat-label">{s.label}</div>
            <div className="stat-pair">
              <div className="stat-side">
                <span className="stat-num dimnum">
                  <CountUp to={s.ecdsa} run={seen} />
                  <span className="of">/1,000</span>
                </span>
                <span className="stat-who">ECDSA</span>
              </div>
              <div className="stat-side">
                <span className={`stat-num ${s.good === "low" ? "goodnum" : "goodnum"}`}>
                  <CountUp to={s.lien} run={seen} />
                  <span className="of">/1,000</span>
                </span>
                <span className="stat-who">Lien</span>
              </div>
            </div>
            {s.note && <div className="stat-note">{s.note}</div>}
          </div>
        ))}
      </div>
    </section>
  );
}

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
        if (!isAddress(debtor)) throw new Error("Enter the customer as a 0x address.");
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
    <section className="section" id="check">
      <div className="section-head">
        <h2>Check an invoice before you lend</h2>
        <p>No wallet needed. Lien keeps only a fingerprint of each invoice, read live from the QoreChain testnet.</p>
      </div>
      <div className="window">
        <div className="form-grid">
          <label>
            Customer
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
        <div className="form-actions">
          <button className="primary" disabled={busy} onClick={() => check()}>
            <Search size={15} strokeWidth={2} /> {busy ? "Checking…" : "Check invoice"}
          </button>
          <span className="or">or try one from the testnet run</span>
          <button disabled={busy} onClick={() => check(run.invoices["INV-4471"] as Hex)}>
            INV-4471
          </button>
          <button disabled={busy} onClick={() => check(run.invoices["INV-4472"] as Hex)}>
            INV-4472
          </button>
        </div>
        {(result || error) && (
          <div className="result">
            {error && (
              <div className="result-row bad">
                <CircleX {...ICON} /> {error}
              </div>
            )}
            {result && !result.f && (
              <div className="result-row good">
                <span className="icon-circle good">
                  <CircleCheck {...ICON} />
                </span>
                <div>
                  <div className="result-title">Never financed</div>
                  <div className="result-text">Fund it once the supplier's pledge and the customer's confirmation check out.</div>
                </div>
              </div>
            )}
            {result?.f && (
              <div className={`result-row ${result.cheat ? "bad" : "warn"}`}>
                <span className={`icon-circle ${result.cheat ? "bad" : "warn"}`}>
                  {result.cheat ? <ShieldAlert {...ICON} /> : <Fingerprint {...ICON} />}
                </span>
                <div>
                  <div className="result-title">{result.cheat ? "Pledged twice. Do not fund." : "Already financed"}</div>
                  <div className="result-text">
                    Lender <a href={addrUrl(result.f.lender)}>{short(result.f.lender, 4)}</a> advanced {formatEther(result.f.advance)} QOR to
                    supplier <a href={addrUrl(result.f.supplier)}>{short(result.f.supplier, 4)}</a> on{" "}
                    {new Date(Number(result.f.fundedAt) * 1000).toUTCString().replace(" GMT", " UTC")}.{" "}
                    {result.cheat
                      ? "This supplier was caught pledging an invoice twice; their deposit went to the lenders."
                      : "A second lender who funds it is refunded in the same transaction."}
                  </div>
                </div>
              </div>
            )}
            {fingerprint && <div className="fp">fingerprint {fingerprint}</div>}
          </div>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------
function ThreeChecks() {
  const items = [
    {
      icon: <FileSignature size={20} strokeWidth={1.5} />,
      title: "The supplier pledged it",
      text: "To you, by name, for a set advance. The pledge is readable text the supplier signs in QoreX.",
    },
    {
      icon: <UserCheck size={20} strokeWidth={1.5} />,
      title: "The customer confirmed it",
      text: "The company that owes the money signs too. A made-up invoice has no customer to sign it.",
    },
    {
      icon: <Fingerprint size={20} strokeWidth={1.5} />,
      title: "No one financed it before",
      text: "The registry holds each invoice's fingerprint. A second lender's money comes straight back.",
    },
  ];
  const [ref, seen] = useInView<HTMLDivElement>(0.4);
  return (
    <section className="section">
      <div className="section-head">
        <h2>Three checks, one transaction</h2>
        <p>The lender's money moves only if all three pass. QoreChain checks every signature on chain with pqcVerify.</p>
      </div>
      <div className={seen ? "cards3 flowline in" : "cards3 flowline"} ref={ref}>
        <span className="rail" aria-hidden="true">
          <span className="rail-fill" />
        </span>
        {items.map((it, i) => (
          <div key={it.title} className="feature" style={{ ["--i" as any]: i }}>
            <span className="icon-circle lg node">{it.icon}</span>
            <h3>{it.title}</h3>
            <p>{it.text}</p>
          </div>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------
function Recorded() {
  const acts: Record<string, any[]> = {};
  for (const s of run.steps) (acts[s.act] ??= []).push(s);
  const [ref, seen] = useInView<HTMLDivElement>(0.15);
  let k = 0;
  return (
    <section className="section" id="recorded">
      <div className="section-head">
        <h2>It already ran on QoreChain</h2>
        <p>
          Four situations on the diana testnet, against registry <a href={addrUrl(LIEN)}>{short(LIEN, 4)}</a>. Refused attempts
          were sent as real transactions too, so you can open every one.
        </p>
      </div>
      <div className={seen ? "cards2 log in" : "cards2 log"} ref={ref}>
        {Object.entries(acts).map(([act, steps]) => {
          const [n, ...title] = act.split(". ");
          return (
            <div key={act} className="feature act">
              <div className="act-head">
                <span className="step">{n}</span>
                <h3>{title.join(". ")}</h3>
              </div>
              <ul>
                {steps.map((s: any, i: number) => (
                  <li key={i} style={{ ["--d" as any]: `${(k++) * 90}ms` }}>
                    {s.ok ? <CircleCheck {...ICON} className="ok" /> : <CircleX {...ICON} className="no" />}
                    <span className="step-text">
                      {s.step}
                      {s.error && <span className="why">Refused by the chain: {String(s.error).split("\n")[0].replace(/\.$/, "")}</span>}
                    </span>
                    {s.tx ? (
                      <a className="tx" href={txUrl(s.tx)} target="_blank" rel="noreferrer" aria-label="Open transaction">
                        <ArrowUpRight size={14} strokeWidth={1.75} />
                      </a>
                    ) : (
                      <span />
                    )}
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
  return r ? `The chain refused it: no open EVM window (${r}). Approve a window for the registry in QoreX, then try again.` : errText(e);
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
      setMsg("Approve the deposit in QoreX.");
      const h = await writeContractAsync({ address: LIEN, abi: lienAbi, functionName: "postDeposit", value: qor(deposit) });
      setMsg(`Deposit posted: ${h}`);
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
      setMsg("QoreX shows you exactly this text. Sign it with your post-quantum key.");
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
      setMsg("Pledge signed. Send this packet to your customer.");
    } catch (e) {
      setMsg(errText(e));
    }
  };

  return (
    <div className="flow">
      <p className="flow-intro">
        You need cash before your customer pays. Post a deposit once, then pledge each invoice to one lender. Pledging the same
        invoice twice costs you the deposit.
      </p>
      <div className="inline">
        <span className="muted small">
          {address && state ? (state.exists ? `Your deposit: ${formatEther(state.deposit)} QOR${state.closed ? " (closed)" : ""}` : "No deposit yet") : "Deposit"}
        </span>
        <input className="narrow" value={deposit} onChange={(e) => setDeposit(e.target.value)} aria-label="Deposit in QOR" />
        <button onClick={post} disabled={!address}>
          Post deposit
        </button>
      </div>
      <div className="form-grid three">
        <label>
          Customer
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
          Lender
          <input value={lender} onChange={(e) => setLender(e.target.value.trim())} placeholder="0x…" />
        </label>
        <label>
          Advance (QOR)
          <input value={advance} onChange={(e) => setAdvance(e.target.value)} />
        </label>
      </div>
      <button className="primary" onClick={pledge} disabled={!address || !isAddress(debtor) || !isAddress(lender)}>
        <FileSignature size={15} strokeWidth={2} /> Sign pledge in QoreX
      </button>
      {text && <pre className="signed">{text}</pre>}
      {packet && <textarea readOnly className="packet" value={packet} onFocus={(e) => e.target.select()} />}
      {msg && <p className="msg">{msg}</p>}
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
      setMsg(`That isn't a Lien packet (${errText(e)}). Paste the whole packet your supplier sent.`);
    }
  };
  const confirm = async () => {
    try {
      const p = decodePacket(packet);
      const { sig } = await signWithQoreX(text);
      setOut(encodePacket({ ...p, confirmSig: sig }));
      setMsg("Confirmed. Send this packet to the lender.");
    } catch (e) {
      setMsg(errText(e));
    }
  };
  return (
    <div className="flow">
      <p className="flow-intro">
        Your supplier wants to borrow against an invoice you owe. Confirm it only if it is real: the lender pays only with your
        signature.
      </p>
      <textarea className="packet" placeholder="Paste the packet from your supplier" value={packet} onChange={(e) => setPacket(e.target.value)} />
      <div className="inline">
        <button onClick={show} disabled={!packet}>
          Show what I'm confirming
        </button>
        <button className="primary" onClick={confirm} disabled={!text}>
          <BadgeCheck size={15} strokeWidth={2} /> I owe this. Sign in QoreX
        </button>
      </div>
      {text && <pre className="signed">{text}</pre>}
      {out && <textarea readOnly className="packet" value={out} onFocus={(e) => e.target.select()} />}
      {msg && <p className="msg">{msg}</p>}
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
        { label: `Supplier has a ${formatEther(s.deposit)} QOR deposit and an open account`, ok: s.exists && !s.closed },
        { label: "Supplier signed the pledge", ok: !!p.pledgeSig },
        { label: "Customer has a registered post-quantum key", ok: cust.registered && cust.proven },
        { label: "Customer confirmed the invoice", ok: !!p.confirmSig },
        { label: prior ? `Already financed by ${short(prior.lender, 4)}. Your money would come straight back.` : "Never financed before", ok: !prior },
        { label: "The pledge names you as the lender", ok: !!address && address.toLowerCase() === p.lender.toLowerCase() },
      ]);
    } catch (e) {
      setMsg(`That isn't a Lien packet (${errText(e)}). Paste the packet with both signatures.`);
    }
  };

  const fund = async () => {
    try {
      const p = decodePacket(packet);
      const key = await pqcKey(p.supplier);
      setMsg("The chain checks both signatures with pqcVerify. Approve in QoreX.");
      const h = await writeContractAsync({
        address: LIEN,
        abi: lienAbi,
        functionName: "fund",
        args: [p.supplier, toInvoice(p.invoice), { lender: p.lender, advance: BigInt(p.advance), signature: p.pledgeSig! }, p.confirmSig!, key.pubkey],
        value: BigInt(p.advance),
      });
      setMsg(`Funded: ${h}`);
    } catch (e) {
      setMsg(windowHint(e));
    }
  };

  return (
    <div className="flow">
      <p className="flow-intro">Paste the packet. Fund only when every check passes; the chain checks all of it again in the same transaction.</p>
      <textarea className="packet" placeholder="Paste the packet with the supplier's pledge and the customer's confirmation" value={packet} onChange={(e) => setPacket(e.target.value)} />
      <button onClick={inspect} disabled={!packet}>
        Run the checks
      </button>
      {checks && (
        <ul className="checklist">
          {checks.map((c, i) => (
            <li key={i}>
              {c.ok ? <CircleCheck {...ICON} className="ok" /> : <CircleX {...ICON} className="no" />} {c.label}
            </li>
          ))}
        </ul>
      )}
      <button className="primary" onClick={fund} disabled={!checks || !address}>
        <Landmark size={15} strokeWidth={2} /> Fund the advance
      </button>
      {msg && <p className="msg">{msg}</p>}
    </div>
  );
}

function UseIt() {
  const [tab, setTab] = useState<"supplier" | "customer" | "lender">("supplier");
  const hasQoreX = typeof window !== "undefined" && !!qorexNative();
  const tabs = [
    { id: "supplier" as const, icon: <Store size={15} strokeWidth={1.75} />, label: "Supplier" },
    { id: "customer" as const, icon: <UserCheck size={15} strokeWidth={1.75} />, label: "Customer" },
    { id: "lender" as const, icon: <Landmark size={15} strokeWidth={1.75} />, label: "Lender" },
  ];
  return (
    <section className="section" id="use">
      <div className="section-head row-head">
        <div>
          <h2>Finance an invoice yourself</h2>
          <p>Three people, three signatures in QoreX. The lender's transaction checks all of them.</p>
        </div>
        <ConnectButton chainStatus="icon" showBalance={false} />
      </div>
      <div className="window">
        <div className="seg" role="tablist">
          {tabs.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={tab === t.id ? "seg-btn on" : "seg-btn"} onClick={() => setTab(t.id)}>
              {t.icon} {t.label}
            </button>
          ))}
        </div>
        {!hasQoreX && (
          <p className="notice">
            Signing needs the <a href="https://qorechain.io/qorex">QoreX wallet</a> on the testnet. The checker and the testnet run
            above work without it.
          </p>
        )}
        {tab === "supplier" ? <Supplier /> : tab === "customer" ? <Customer /> : <Lender />}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------
function OpenApp() {
  const steps = [
    { icon: <Store size={18} strokeWidth={1.5} />, who: "Supplier", what: "Pledge an invoice to one lender and get a link for your customer." },
    { icon: <UserCheck size={18} strokeWidth={1.5} />, who: "Customer", what: "Open the link, read the invoice, confirm you owe it." },
    { icon: <Landmark size={18} strokeWidth={1.5} />, who: "Lender", what: "Open the next link. All checks green: fund the advance." },
  ];
  return (
    <section className="section" id="use">
      <div className="open-app">
        <div>
          <h2>Finance an invoice yourself</h2>
          <p>Three people, three signatures in QoreX, linked by shareable links. The lender's transaction checks all of it.</p>
          <a className="btn primary" href="#/app">
            Open the app <ArrowUpRight size={15} strokeWidth={2} />
          </a>
        </div>
        <ol className="who">
          {steps.map((s) => (
            <li key={s.who}>
              <span className="icon-circle">{s.icon}</span>
              <span>
                <b>{s.who}</b>
                {s.what}
              </span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

export function App() {
  const [hash, setHash] = useState(() => (typeof location !== "undefined" ? location.hash : ""));
  useEffect(() => {
    const on = () => {
      setHash(location.hash);
      if (location.hash.startsWith("#/app")) window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  if (hash.startsWith("#/app")) return <LienApp route={parseRoute(hash)} />;
  return (
    <>
      <div className="nav-wrap">
        <header className="nav">
          <a className="brand" href="#">
            <span className="brand-mark" aria-hidden="true" />
            Lien
          </a>
          <nav className="links">
            <a href="#check">Check an invoice</a>
            <a href="#evidence">Evidence</a>
            <a href="#recorded">Testnet run</a>
            <a href="https://github.com/tomcode1000/lien">GitHub</a>
          </nav>
          <a className="btn primary sm" href="#/app">
            Open the app <ArrowUpRight size={14} strokeWidth={2} />
          </a>
        </header>
      </div>

      <div className="hero">
        <div className="hero-art" aria-hidden="true">
          <span className="bar b1" />
          <span className="bar b2" />
          <span className="glow" />
        </div>
        <div className="hero-inner">
          <a className="pill" href="#recorded">
            <span className="dot" /> Live on the QoreChain testnet
          </a>
          <h1>Finance an invoice once.</h1>
          <p className="lede">
            Lenders lose millions to invoices that are fake or financed twice
            <a className="cite" href="https://github.com/tomcode1000/lien/blob/master/docs/REFERENCES.md" title="Sources">
              [1]
            </a>
            . Lien moves a lender's money only when the
            supplier pledged it, the customer confirmed it, and no one financed it before.
          </p>
          <div className="hero-actions">
            <a className="btn primary" href="#check">
              <Search size={15} strokeWidth={2} /> Check an invoice
            </a>
            <a className="btn" href="#recorded">
              See the testnet run
            </a>
          </div>
          <div className="meta">
            ML-DSA-87 signatures | checked by pqcVerify |{" "}
            <a href="https://github.com/tomcode1000/lien/blob/master/docs/TESTS.md">69 tests</a> |{" "}
            <a href={addrUrl(LIEN)}>qorechain-diana</a>
          </div>
          <HeroWindow />
        </div>
      </div>

      <main className="wrap">
        <ThreeChecks />
        <Checker />
        <Evidence />
        <Recorded />
        <OpenApp />
      </main>

      <footer className="footer">
        <div className="wrap footer-in">
          <span className="brand small-brand">
            <span className="brand-mark" aria-hidden="true" />
            Lien
          </span>
          <span className="meta">
            registry {short(LIEN, 4)} | testnet only, test QOR has no value | <a href="https://github.com/tomcode1000/lien">source</a>
          </span>
        </div>
      </footer>
    </>
  );
}
